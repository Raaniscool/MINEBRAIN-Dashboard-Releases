#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use chrono::{DateTime, Local, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use sysinfo::System;
use tauri::{AppHandle, Emitter, Manager, State};
use zip::{write::SimpleFileOptions, ZipWriter};

const LOG_LIMIT: usize = 500;
const ACTIVITY_LIMIT: usize = 5000;
const TELEMETRY_PORT: u16 = 8766;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    project_dir: String,
    server_dir: String,
    host: String,
    minecraft_port: u16,
    brain_port: u16,
    java_command: String,
    node_command: String,
    baseline: bool,
    start_server: bool,
    backups_dir: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct ProcessStatus {
    status: String,
    detail: String,
    managed: bool,
    pid: Option<u32>,
}

#[derive(Clone)]
struct ManagedProcess {
    pid: u32,
}

struct Inner {
    settings: Settings,
    statuses: HashMap<String, ProcessStatus>,
    children: HashMap<String, Child>,
    logs: Vec<Value>,
    telemetry: Vec<Value>,
    activity: Vec<Value>,
    server_started_at: Option<u64>,
    update_state: Value,
}

struct AppState {
    inner: Arc<Mutex<Inner>>,
    data_dir: PathBuf,
}

fn default_settings() -> Settings {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let docs = home.join("Documents");
    let project = docs.join("MinecraftAI");
    Settings {
        project_dir: project.to_string_lossy().to_string(),
        server_dir: docs.join("MinecraftAI-Server-1.21.11").to_string_lossy().to_string(),
        host: "127.0.0.1".into(),
        minecraft_port: 25565,
        brain_port: 8765,
        java_command: "java".into(),
        node_command: "node".into(),
        baseline: false,
        start_server: true,
        backups_dir: project.join("backups").to_string_lossy().to_string(),
    }
}

fn settings_path(data_dir: &Path) -> PathBuf { data_dir.join("settings.json") }
fn activity_path(data_dir: &Path) -> PathBuf { data_dir.join("activity").join("minebrain-activity.ndjson") }

fn status(status: &str, detail: &str, managed: bool, pid: Option<u32>) -> ProcessStatus {
    ProcessStatus { status: status.into(), detail: detail.into(), managed, pid }
}

fn emit_status(app: &AppHandle, inner: &Inner) {
    let _ = app.emit("app:status", json!({
        "processes": inner.statuses,
        "settings": inner.settings,
        "serverStartedAt": inner.server_started_at
    }));
}

fn append_activity(app: &AppHandle, state: &AppState, kind: &str, data: Value) {
    let stamp = Utc::now().to_rfc3339();
    let item = json!({"kind": kind, "timestamp": stamp, "data": data});
    if let Ok(mut inner) = state.inner.lock() {
        inner.activity.push(item.clone());
        if inner.activity.len() > ACTIVITY_LIMIT { let excess = inner.activity.len() - ACTIVITY_LIMIT; inner.activity.drain(0..excess); }
        if kind == "log" {
            inner.logs.push(item["data"].clone());
            if inner.logs.len() > LOG_LIMIT { inner.logs.remove(0); }
        } else if kind == "telemetry" {
            inner.telemetry.push(item["data"].clone());
            if inner.telemetry.len() > LOG_LIMIT { inner.telemetry.remove(0); }
        }
    }
    let path = activity_path(&state.data_dir);
    if let Some(parent) = path.parent() { let _ = fs::create_dir_all(parent); }
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{}", item);
    }
    let _ = app.emit("app:activity-batch", vec![item]);
}

fn log(app: &AppHandle, state: &AppState, source: &str, message: impl Into<String>, level: &str) {
    append_activity(app, state, "log", json!({
        "source": source, "message": message.into(), "level": level, "timestamp": Utc::now().to_rfc3339()
    }));
}

fn port_open(host: &str, port: u16) -> bool {
    let address = format!("{host}:{port}");
    address.parse().ok().map(|addr| TcpStream::connect_timeout(&addr, Duration::from_millis(500)).is_ok()).unwrap_or(false)
}

fn push_varint(mut value: u32, out: &mut Vec<u8>) {
    loop {
        if value & !0x7f == 0 { out.push(value as u8); return; }
        out.push(((value & 0x7f) | 0x80) as u8);
        value >>= 7;
    }
}

fn read_varint(stream: &mut TcpStream) -> Result<u32,String> {
    let mut result=0u32;
    for index in 0..5 {
        let mut byte=[0u8;1];stream.read_exact(&mut byte).map_err(|e|e.to_string())?;
        result |= ((byte[0]&0x7f) as u32) << (7*index);
        if byte[0]&0x80==0{return Ok(result);}
    }
    Err("Invalid Minecraft status packet length.".into())
}

fn write_mc_string(value:&str,out:&mut Vec<u8>){
    let bytes=value.as_bytes();push_varint(bytes.len() as u32,out);out.extend_from_slice(bytes);
}

fn flatten_motd(value:&Value)->String{
    if let Some(s)=value.as_str(){return s.to_string();}
    let mut out=value.get("text").and_then(Value::as_str).unwrap_or("").to_string();
    if let Some(extra)=value.get("extra").and_then(Value::as_array){for item in extra{out.push_str(&flatten_motd(item));}}
    out
}

fn minecraft_status(host:&str,port:u16)->Value{
    let address=format!("{host}:{port}");
    let Ok(addr)=address.parse() else{return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});};
    let Ok(mut stream)=TcpStream::connect_timeout(&addr,Duration::from_millis(900)) else{return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});};
    let _=stream.set_read_timeout(Some(Duration::from_millis(1200)));
    let _=stream.set_write_timeout(Some(Duration::from_millis(1200)));
    let mut handshake=Vec::new();push_varint(0,&mut handshake);push_varint(765,&mut handshake);write_mc_string(host,&mut handshake);handshake.extend_from_slice(&port.to_be_bytes());push_varint(1,&mut handshake);
    let mut packet=Vec::new();push_varint(handshake.len() as u32,&mut packet);packet.extend(handshake);packet.extend_from_slice(&[1,0]);
    if stream.write_all(&packet).is_err(){return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});}
    let Ok(length)=read_varint(&mut stream) else{return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});};
    if length>1024*1024{return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});}
    let mut frame=vec![0u8;length as usize];if stream.read_exact(&mut frame).is_err(){return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});}
    let mut cursor=0usize;
    while cursor<frame.len() && frame[cursor]&0x80!=0{cursor+=1;}cursor+=1;
    let mut string_len=0u32;let mut shift=0;
    loop{if cursor>=frame.len()||shift>28{return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});}let byte=frame[cursor];cursor+=1;string_len|=((byte&0x7f) as u32)<<shift;if byte&0x80==0{break;}shift+=7;}
    if cursor+string_len as usize>frame.len(){return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});}
    let Ok(doc)=serde_json::from_slice::<Value>(&frame[cursor..cursor+string_len as usize]) else{return json!({"online":false,"playersOnline":0,"playersMax":0,"players":[],"version":"Offline","motd":""});};
    let players=&doc["players"];
    json!({
        "online":true,
        "version":doc["version"]["name"].as_str().unwrap_or("Unknown"),
        "protocol":doc["version"]["protocol"],
        "playersOnline":players["online"].as_u64().unwrap_or(0),
        "playersMax":players["max"].as_u64().unwrap_or(0),
        "players":players["sample"].as_array().cloned().unwrap_or_default().iter().take(50).map(|p|p["name"].as_str().unwrap_or("Unknown")).collect::<Vec<_>>(),
        "motd":flatten_motd(&doc["description"]),
        "favicon":doc["favicon"].is_string()
    })
}

fn wait_for_port(host: &str, port: u16, timeout: Duration) -> bool {
    let started = std::time::Instant::now();
    while started.elapsed() < timeout {
        if port_open(host, port) { return true; }
        thread::sleep(Duration::from_millis(500));
    }
    false
}

fn read_properties(dir: &str) -> (bool, HashMap<String, String>) {
    let path = Path::new(dir).join("server.properties");
    let Ok(text) = fs::read_to_string(&path) else { return (false, HashMap::new()); };
    let mut values = HashMap::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('!') { continue; }
        if let Some((k, v)) = line.split_once('=') { values.insert(k.trim().to_string(), v.trim().to_string()); }
    }
    (true, values)
}

fn system_metrics() -> Value {
    let mut sys = System::new();
    sys.refresh_cpu_all();
    sys.refresh_memory();
    json!({
        "cpuPercent": sys.global_cpu_usage(),
        "cpuCores": sys.cpus().len(),
        "memoryTotalBytes": sys.total_memory(),
        "memoryUsedBytes": sys.used_memory(),
        "memoryFreeBytes": sys.available_memory(),
        "memoryUsedPercent": if sys.total_memory() > 0 { (sys.used_memory() as f64 / sys.total_memory() as f64 * 1000.0).round()/10.0 } else { 0.0 },
        "uptimeSeconds": System::uptime(),
        "platform": std::env::consts::OS,
        "release": "",
        "hostname": System::host_name().unwrap_or_default()
    })
}

fn default_statuses() -> HashMap<String, ProcessStatus> {
    HashMap::from([
        ("server".into(), status("stopped", "Not running", false, None)),
        ("brain".into(), status("stopped", "Not running", false, None)),
        ("body".into(), status("stopped", "Not running", false, None)),
    ])
}

fn save_settings_file(state: &AppState) -> Result<(), String> {
    let inner = state.inner.lock().map_err(|e| e.to_string())?;
    fs::create_dir_all(&state.data_dir).map_err(|e| e.to_string())?;
    fs::write(settings_path(&state.data_dir), serde_json::to_vec_pretty(&inner.settings).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn load_activity(data_dir: &Path) -> Vec<Value> {
    let path = activity_path(data_dir);
    let Ok(text) = fs::read_to_string(path) else { return Vec::new(); };
    text.lines().rev().take(ACTIVITY_LIMIT).filter_map(|line| serde_json::from_str(line).ok()).collect::<Vec<_>>().into_iter().rev().collect()
}

fn initialize(app: &AppHandle, state: &AppState) {
    let path = settings_path(&state.data_dir);
    let settings = fs::read_to_string(path).ok().and_then(|s| serde_json::from_str::<Settings>(&s).ok()).unwrap_or_else(default_settings);
    if let Ok(mut inner) = state.inner.lock() {
        inner.settings = settings;
        inner.activity = load_activity(&state.data_dir);
        inner.logs = inner.activity.iter().filter(|x| x["kind"] == "log").map(|x| x["data"].clone()).rev().take(LOG_LIMIT).collect::<Vec<_>>().into_iter().rev().collect();
        inner.telemetry = inner.activity.iter().filter(|x| x["kind"] == "telemetry").map(|x| x["data"].clone()).rev().take(LOG_LIMIT).collect::<Vec<_>>().into_iter().rev().collect();
    }
    let _ = save_settings_file(state);
    start_telemetry_listener(app.clone(), state.inner.clone(), state.data_dir.clone());
}

fn start_telemetry_listener(app: AppHandle, inner: Arc<Mutex<Inner>>, data_dir: PathBuf) {
    thread::spawn(move || {
        let Ok(listener) = TcpListener::bind(("127.0.0.1", TELEMETRY_PORT)) else {
            let _ = app.emit("app:update", json!({"status":"warning","message":"Could not bind local telemetry port 8766."}));
            return;
        };
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            let inner = inner.clone();
            let data_dir = data_dir.clone();
            thread::spawn(move || {
                let mut reader = BufReader::new(stream);
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 { break; }
                    if line.len() > 2 * 1024 * 1024 { break; }
                    let Ok(raw) = serde_json::from_str::<Value>(&line) else { continue; };
                    let payload = raw.get("payload").filter(|v| v.is_object()).unwrap_or(&raw);
                    let record_type = raw.get("type").and_then(Value::as_str).unwrap_or("event");
                    let data = if record_type == "event" { payload.get("data").filter(|v| v.is_object()).unwrap_or(payload) } else { payload };
                    let event_type = payload.get("event_type").and_then(Value::as_str).unwrap_or(if record_type == "snapshot" {"observation"} else {record_type});
                    let item = json!({
                        "eventType": event_type,
                        "recordType": record_type,
                        "timestamp": raw.get("timestamp").or_else(|| payload.get("timestamp")).cloned().unwrap_or(json!(Utc::now().to_rfc3339())),
                        "data": data,
                        "raw": raw
                    });
                    let envelope = json!({"kind":"telemetry","timestamp":Utc::now().to_rfc3339(),"data":item});
                    if let Ok(mut guard) = inner.lock() {
                        guard.telemetry.push(item.clone());
                        if guard.telemetry.len() > LOG_LIMIT { guard.telemetry.remove(0); }
                        guard.activity.push(envelope.clone());
                        if guard.activity.len() > ACTIVITY_LIMIT { guard.activity.remove(0); }
                    }
                    let path = activity_path(&data_dir);
                    if let Some(parent) = path.parent() { let _ = fs::create_dir_all(parent); }
                    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) { let _ = writeln!(file, "{}", envelope); }
                    let _ = app.emit("app:telemetry", item);
                    let _ = app.emit("app:activity-batch", vec![envelope]);
                }
            });
        }
    });
}

fn snapshot(app: &AppHandle, state: &AppState) -> Result<Value, String> {
    let (settings, statuses, logs, telemetry, activity, server_started_at) = {
        let mut inner = state.inner.lock().map_err(|e| e.to_string())?;
        let finished = inner.children.iter_mut().filter_map(|(name, child)| {
            child.try_wait().ok().flatten().map(|exit| (name.clone(), exit.success()))
        }).collect::<Vec<_>>();
        for (name, success) in finished {
            inner.children.remove(&name);
            inner.statuses.insert(name, status(if success {"stopped"} else {"error"}, if success {"Process exited."} else {"Process exited unexpectedly."}, false, None));
        }
        (inner.settings.clone(), inner.statuses.clone(), inner.logs.clone(), inner.telemetry.clone(), inner.activity.clone(), inner.server_started_at)
    };
    let (exists, properties) = read_properties(&settings.server_dir);
    let brain = port_open(&settings.host, settings.brain_port);
    let server_info = minecraft_status(&settings.host, settings.minecraft_port);
    let minecraft = server_info["online"].as_bool().unwrap_or(false);
    let mut statuses = statuses;
    if minecraft && statuses["server"].status == "stopped" { statuses.insert("server".into(), status("external", "Minecraft server detected on the network", false, None)); }
    if minecraft && statuses["server"].managed { let pid=statuses["server"].pid; statuses.insert("server".into(),status("online","Minecraft Java server is accepting connections",true,pid)); }
    if !minecraft && statuses["server"].managed && ["online","stopping","starting"].contains(&statuses["server"].status.as_str()) { statuses.insert("server".into(),status("stopped","Minecraft server is offline",false,None)); }
    if brain && statuses["brain"].status == "stopped" { statuses.insert("brain".into(), status("external", "Python brain detected on port", false, None)); }
    if brain && statuses["brain"].managed { let pid=statuses["brain"].pid; statuses.insert("brain".into(),status("online","Python brain is connected",true,pid)); }
    if !brain && statuses["brain"].managed && ["online","stopping","starting"].contains(&statuses["brain"].status.as_str()) { statuses.insert("brain".into(),status("stopped","Python brain is offline",false,None)); }
    if let Ok(mut inner) = state.inner.lock() { inner.statuses = statuses.clone(); }
    let _ = app.emit("app:status", json!({"processes":statuses,"settings":settings}));
    Ok(json!({
        "processes": statuses,
        "server": server_info,
        "properties": properties,
        "propertiesExist": exists,
        "system": system_metrics(),
        "settings": settings,
        "logs": logs,
        "telemetry": telemetry,
        "activity": activity.iter().rev().take(2000).cloned().collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>(),
        "activityMeta": {"sizeBytes": fs::metadata(activity_path(&state.data_dir)).map(|m|m.len()).unwrap_or(0),"cachedRecords":activity.len()},
        "serverStartedAt": server_started_at
    }))
}

fn spawn_log_reader<R: Read + Send + 'static>(stream: R, app: AppHandle, state_ptr: Arc<Mutex<Inner>>, data_dir: PathBuf, source: String) {
    thread::spawn(move || {
        for line in BufReader::new(stream).lines().flatten() {
            let data = json!({"source":source,"message":line,"level":"info","timestamp":Utc::now().to_rfc3339()});
            let item = json!({"kind":"log","timestamp":Utc::now().to_rfc3339(),"data":data});
            if let Ok(mut inner) = state_ptr.lock() {
                inner.logs.push(data.clone());
                if inner.logs.len() > LOG_LIMIT { inner.logs.remove(0); }
                inner.activity.push(item.clone());
                if inner.activity.len() > ACTIVITY_LIMIT { let excess = inner.activity.len() - ACTIVITY_LIMIT; inner.activity.drain(0..excess); }
            }
            let path = activity_path(&data_dir);
            if let Some(parent) = path.parent() { let _ = fs::create_dir_all(parent); }
            if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) { let _ = writeln!(file, "{}", item); }
            let _ = app.emit("app:log", data);
            let _ = app.emit("app:activity-batch", vec![item]);
        }
    });
}

fn spawn_service(app: &AppHandle, state: &AppState, name: &str, command: &str, args: &[&str], cwd: &str) -> Result<(), String> {
    {
        let inner = state.inner.lock().map_err(|e| e.to_string())?;
        if inner.children.contains_key(name) { return Ok(()); }
    }
    let mut builder = Command::new(command);
    builder.args(args).current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if name == "body" { builder.env("MINEBRAIN_DASHBOARD", "1"); }
    let mut child = builder.spawn().map_err(|e| format!("Could not start {name}: {e}"))?;
    let pid = child.id();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    if let Ok(mut inner) = state.inner.lock() {
        inner.children.insert(name.into(), child);
        inner.statuses.insert(name.into(), status("starting", &format!("Started {command}"), true, Some(pid)));
    }
    {
        let inner = state.inner.lock().map_err(|e| e.to_string())?;
        emit_status(app, &inner);
    }
    let state_ptr = state.inner.clone();
    let data_dir = state.data_dir.clone();
    let source = name.to_string();
    if let Some(stream) = stdout {
        spawn_log_reader(stream, app.clone(), state_ptr.clone(), data_dir.clone(), source.clone());
    }
    if let Some(stream) = stderr {
        spawn_log_reader(stream, app.clone(), state_ptr, data_dir, source);
    }
    log(app,state,"dashboard",format!("{name} process started (PID {pid})."),"info");
    Ok(())
}

fn external_body_pid() -> Option<u32> {
    #[cfg(windows)] {
        let script = "$p = Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.CommandLine -match 'body_agent\\.js' } | Select-Object -First 1 -ExpandProperty ProcessId; if ($p) { $p }";
        let output = Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command",script]).output().ok()?;
        return String::from_utf8_lossy(&output.stdout).trim().parse().ok();
    }
    #[cfg(not(windows))] {
        let output = Command::new("pgrep").args(["-f","body_agent.js"]).output().ok()?;
        return String::from_utf8_lossy(&output.stdout).lines().next()?.trim().parse().ok();
    }
}

fn start_one(app: &AppHandle, state: &AppState, name: &str) -> Result<(), String> {
    let settings = state.inner.lock().map_err(|e|e.to_string())?.settings.clone();
    match name {
        "server" => {
            if port_open(&settings.host,settings.minecraft_port) {
                if let Ok(mut i)=state.inner.lock(){i.statuses.insert("server".into(),status("external","Minecraft server is already running outside Dashboard",false,None));}
                return Ok(());
            }
            if !settings.start_server {return Err("Enable server startup in Settings or start the server separately.".into());}
            if !Path::new(&settings.server_dir).join("server.jar").exists(){return Err(format!("server.jar not found in {}",settings.server_dir));}
            spawn_service(app,state,"server",&settings.java_command,&["-Xms1G","-Xmx2G","-jar","server.jar","nogui"],&settings.server_dir)?;
            if !wait_for_port(&settings.host,settings.minecraft_port,Duration::from_secs(150)){return Err("Minecraft server did not become ready before timeout.".into());}
            if let Ok(mut i)=state.inner.lock(){
                i.server_started_at=Some(now_ms());
                let pid=i.children.get("server").map(Child::id);
                i.statuses.insert("server".into(),status("online","Minecraft Java server is accepting connections",true,pid));
            }
        }
        "brain" => {
            if port_open(&settings.host,settings.brain_port) {
                if let Ok(mut i)=state.inner.lock(){i.statuses.insert("brain".into(),status("external","Python brain is already running outside Dashboard",false,None));}
                return Ok(());
            }
            let python=Path::new(&settings.project_dir).join(".venv").join("Scripts").join("python.exe");
            if !python.exists(){return Err(format!("Python environment not found: {}",python.display()));}
            let args=if settings.baseline {vec!["-m","brain.server","--baseline"]}else{vec!["-m","brain.server"]};
            spawn_service(app,state,"brain",python.to_string_lossy().as_ref(),&args,&settings.project_dir)?;
            if !wait_for_port(&settings.host,settings.brain_port,Duration::from_secs(45)){return Err("Python brain did not become ready before timeout.".into());}
            if let Ok(mut i)=state.inner.lock(){let pid=i.children.get("brain").map(Child::id);i.statuses.insert("brain".into(),status("online",if settings.baseline {"Connected · baseline mode"} else {"Connected · training mode"},true,pid));}
        }
        "body" => {
            if let Some(pid)=external_body_pid() {
                if let Ok(mut i)=state.inner.lock(){i.statuses.insert("body".into(),status("external","MINEBRAIN body is already running outside Dashboard",false,Some(pid)));}
                return Ok(());
            }
            if !port_open(&settings.host,settings.brain_port){return Err("Python brain is not listening. Start the brain first.".into());}
            let body=Path::new(&settings.project_dir).join("src").join("body_agent.js");
            if !body.exists(){return Err(format!("Body agent not found: {}",body.display()));}
            spawn_service(app,state,"body",&settings.node_command,&["src/body_agent.js"],&settings.project_dir)?;
            if let Ok(mut i)=state.inner.lock(){let pid=i.children.get("body").map(Child::id);i.statuses.insert("body".into(),status("online","MINEBRAIN body process is running",true,pid));}
        }
        _=>return Err(format!("Unknown process: {name}"))
    }
    Ok(())
}

fn now_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64 }

#[tauri::command]
fn get_app_version() -> &'static str { "0.4.0" }

#[tauri::command]
fn get_state(app: AppHandle, state: State<AppState>) -> Result<Value,String> { snapshot(&app,&state) }

#[tauri::command]
fn start_process(app: AppHandle,state:State<AppState>,name:String)->Result<(),String>{start_one(&app,&state,&name)}

#[tauri::command]
fn start_all(app:AppHandle,state:State<AppState>,options:Value)->Value{
    if let Some(b)=options.get("baseline").and_then(Value::as_bool){if let Ok(mut i)=state.inner.lock(){i.settings.baseline=b;}}
    let _=save_settings_file(&state);
    for name in ["server","brain","body"] {if let Err(e)=start_one(&app,&state,name){log(&app,&state,"dashboard",format!("Startup stopped: {e}"),"error");return json!({"ok":false,"error":e});}}
    json!({"ok":true})
}

#[tauri::command]
fn stop_process(app:AppHandle,state:State<AppState>,name:String)->Result<(),String>{
    let mut inner=state.inner.lock().map_err(|e|e.to_string())?;
    if let Some(mut child)=inner.children.remove(&name){
        if name=="server" {if let Some(mut stdin)=child.stdin.take(){let _=stdin.write_all(b"stop\n");}}
        else {let _=child.kill();}
        inner.statuses.insert(name.clone(),status("stopping","Stopping process…",true,Some(child.id())));
        thread::spawn(move||{let _=child.wait();});
        Ok(())
    } else {
        if inner.statuses.get(&name).map(|s|s.status.as_str())==Some("external"){return Err(format!("{name} is running outside Dashboard. Stop it from its original terminal."));}
        inner.statuses.insert(name,status("stopped","Not running",false,None));Ok(())
    }
}

#[tauri::command]
fn restart_process(app:AppHandle,state:State<AppState>,name:String)->Result<(),String>{
    stop_process(app.clone(),state.clone(),name.clone())?;
    thread::sleep(Duration::from_millis(500));
    start_one(&app,&state,&name)
}

#[tauri::command]
fn stop_all(app:AppHandle,state:State<AppState>)->Result<Value,String>{
    let mut errors=Vec::new();
    for name in ["body","brain","server"] {if let Err(e)=stop_process(app.clone(),state.clone(),name.into()){errors.push(format!("{name}: {e}"));}}
    if !errors.is_empty(){return Err(errors.join("\n"));}
    Ok(json!({"ok":true}))
}

#[tauri::command]
fn send_server_command(state:State<AppState>,command:String)->Result<Value,String>{
    let text=command.trim();
    if text.is_empty(){return Err("Enter a server command first.".into());}
    if text.len()>240{return Err("Server command is too long.".into());}
    let mut inner=state.inner.lock().map_err(|e|e.to_string())?;
    let child=inner.children.get_mut("server").ok_or("Console commands are available only for a server started by Dashboard.")?;
    let stdin=child.stdin.as_mut().ok_or("Server console input is unavailable.")?;
    writeln!(stdin,"{text}").map_err(|e|e.to_string())?;
    Ok(json!({"ok":true}))
}

#[tauri::command]
fn save_server_properties(state:State<AppState>,changes:HashMap<String,Value>)->Result<Value,String>{
    let mut inner=state.inner.lock().map_err(|e|e.to_string())?;
    if ["online","external","starting"].contains(&inner.statuses["server"].status.as_str()){return Err("Stop the Minecraft server before saving server.properties.".into());}
    let allowed=["motd","gamemode","difficulty","max-players","view-distance","simulation-distance","white-list","pvp","spawn-protection","allow-nether"];
    let mut values=read_properties(&inner.settings.server_dir).1;
    for (k,v) in changes {
        if !allowed.contains(&k.as_str()){return Err(format!("Unsupported server property: {k}"));}
        let value=v.as_str().map(str::to_owned).unwrap_or_else(||v.to_string());
        match k.as_str(){
            "motd" if value.len()>255 || (value.contains('\n') || value.contains('\r'))=>return Err("MOTD must be 255 characters or fewer and cannot contain line breaks.".into()),
            "gamemode" if !["survival","creative","adventure","spectator","0","1","2","3"].contains(&value.to_lowercase().as_str())=>return Err("Invalid game mode.".into()),
            "difficulty" if !["peaceful","easy","normal","hard","0","1","2","3"].contains(&value.to_lowercase().as_str())=>return Err("Invalid difficulty.".into()),
            "white-list"|"pvp"|"allow-nether" if !["true","false"].contains(&value.to_lowercase().as_str())=>return Err(format!("{k} must be true or false.")),
            "max-players"|"view-distance"|"simulation-distance"|"spawn-protection"=>{
                let n=value.parse::<u32>().map_err(|_|format!("{k} must be a whole number."))?;
                let max=if k=="max-players"{1000}else if k=="spawn-protection"{64}else{32};
                let min=if k=="spawn-protection"{0}else{1};
                if n<min||n>max{return Err(format!("{k} must be from {min} to {max}."));}
            },
            _=>{}
        }
        values.insert(k,value);
    }
    let path=Path::new(&inner.settings.server_dir).join("server.properties");
    let original=fs::read_to_string(&path).map_err(|e|e.to_string())?;
    let mut output=String::new();let mut seen=std::collections::HashSet::new();
    for line in original.lines(){
        if let Some((k,_))=line.split_once('='){
            let key=k.trim();
            if let Some(v)=values.get(key){output.push_str(&format!("{key}={v}\n"));seen.insert(key.to_string());continue;}
        }
        output.push_str(line);output.push('\n');
    }
    for (k,v) in values {if allowed.contains(&k.as_str())&&!seen.contains(&k){output.push_str(&format!("{k}={v}\n"));}}
    fs::write(path,output).map_err(|e|e.to_string())?;
    Ok(json!({"saved":true}))
}

#[tauri::command]
fn list_backups(state:State<AppState>)->Vec<Value>{
    let dir=state.inner.lock().map(|i|i.settings.backups_dir.clone()).unwrap_or_default();
    let Ok(entries)=fs::read_dir(dir) else{return Vec::new();};
    let mut list=entries.flatten().filter_map(|e|{
        let p=e.path();if p.extension()?.to_string_lossy().to_lowercase()!="zip"{return None;}
        let m=e.metadata().ok()?;Some(json!({"name":p.file_name()?.to_string_lossy(),"path":p.to_string_lossy(),"sizeBytes":m.len(),"modifiedAt":m.modified().ok().map(|t|DateTime::<Utc>::from(t).to_rfc3339()).unwrap_or_default()}))
    }).collect::<Vec<_>>();
    list.sort_by(|a,b|b["modifiedAt"].as_str().cmp(&a["modifiedAt"].as_str()));list
}

fn add_dir_to_zip(zip:&mut ZipWriter<fs::File>,root:&Path,path:&Path,options:SimpleFileOptions)->Result<(),String>{
    for entry in fs::read_dir(path).map_err(|e|e.to_string())?{
        let entry=entry.map_err(|e|e.to_string())?;let p=entry.path();let rel=p.strip_prefix(root).map_err(|e|e.to_string())?;
        if p.is_dir(){zip.add_directory(format!("{}/",rel.to_string_lossy().replace('\\',"/")),options).map_err(|e|e.to_string())?;add_dir_to_zip(zip,root,&p,options)?;}
        else {zip.start_file(rel.to_string_lossy().replace('\\',"/"),options).map_err(|e|e.to_string())?;let mut f=fs::File::open(p).map_err(|e|e.to_string())?;std::io::copy(&mut f,zip).map_err(|e|e.to_string())?;}
    }Ok(())
}

#[tauri::command]
fn create_backup(state:State<AppState>)->Result<Value,String>{
    let settings=state.inner.lock().map_err(|e|e.to_string())?.settings.clone();
    if port_open(&settings.host,settings.minecraft_port){return Err("Stop the Minecraft server before creating a backup.".into());}
    let (_,props)=read_properties(&settings.server_dir);
    let world=props.get("level-name").cloned().unwrap_or_else(||"world".into());
    if world.contains("..")||(world.contains('/') || world.contains('\\') || world.contains(':')){return Err("Unsafe level-name in server.properties.".into());}
    let world_dir=Path::new(&settings.server_dir).join(&world);
    if !world_dir.is_dir(){return Err(format!("World folder not found: {}",world_dir.display()));}
    fs::create_dir_all(&settings.backups_dir).map_err(|e|e.to_string())?;
    let stamp=Local::now().format("%Y%m%d-%H%M%S");
    let dest=Path::new(&settings.backups_dir).join(format!("world-{stamp}.zip"));
    let file=fs::File::create(&dest).map_err(|e|e.to_string())?;
    let mut zip=ZipWriter::new(file);add_dir_to_zip(&mut zip,&world_dir,&world_dir,SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated))?;zip.finish().map_err(|e|e.to_string())?;
    Ok(json!({"ok":true,"path":dest.to_string_lossy(),"backups":list_backups(state)}))
}

#[tauri::command]
fn open_backup_folder(state:State<AppState>)->Result<(),String>{
    let dir=state.inner.lock().map_err(|e|e.to_string())?.settings.backups_dir.clone();
    fs::create_dir_all(&dir).map_err(|e|e.to_string())?;open::that(dir).map_err(|e|e.to_string())
}

#[tauri::command]
fn save_settings(state:State<AppState>,updates:Value)->Result<Settings,String>{
    let mut inner=state.inner.lock().map_err(|e|e.to_string())?;
    let mut next=inner.settings.clone();
    macro_rules! setstr {($key:literal,$field:ident)=>{if let Some(v)=updates.get($key).and_then(Value::as_str){next.$field=v.into();}}}
    setstr!("projectDir",project_dir);setstr!("serverDir",server_dir);setstr!("backupsDir",backups_dir);setstr!("host",host);setstr!("javaCommand",java_command);setstr!("nodeCommand",node_command);
    if let Some(v)=updates.get("minecraftPort").and_then(Value::as_u64){next.minecraft_port=v as u16;}
    if let Some(v)=updates.get("brainPort").and_then(Value::as_u64){next.brain_port=v as u16;}
    if let Some(v)=updates.get("baseline").and_then(Value::as_bool){next.baseline=v;}
    if let Some(v)=updates.get("startServer").and_then(Value::as_bool){next.start_server=v;}
    inner.settings=next.clone();drop(inner);save_settings_file(&state)?;Ok(next)
}

#[tauri::command]
fn check_paths(state:State<AppState>)->Value{
    let s=state.inner.lock().unwrap().settings.clone();let p=Path::new(&s.project_dir);let d=Path::new(&s.server_dir);
    json!({
        "projectDir":{"path":s.project_dir.clone(),"exists":p.exists(),"bodyAgent":p.join("src/body_agent.js").exists(),"pythonEnvironment":p.join(".venv/Scripts/python.exe").exists()},
        "serverDir":{"path":s.server_dir.clone(),"exists":d.exists(),"serverJar":d.join("server.jar").exists(),"properties":d.join("server.properties").exists()},
        "backupsDir":{"path":s.backups_dir.clone(),"exists":Path::new(&s.backups_dir).exists()}
    })
}

#[tauri::command]
fn browse_folder(state:State<AppState>,key:String)->Result<Option<String>,String>{
    let Some(path)=rfd::FileDialog::new().pick_folder() else{return Ok(None);};
    let value=path.to_string_lossy().to_string();
    let mut inner=state.inner.lock().map_err(|e|e.to_string())?;
    match key.as_str(){"serverDir"=>inner.settings.server_dir=value.clone(),"backupsDir"=>inner.settings.backups_dir=value.clone(),_=>inner.settings.project_dir=value.clone()}
    drop(inner);save_settings_file(&state)?;Ok(Some(value))
}

#[tauri::command]
fn check_updates(state:State<AppState>)->Value{
    let v=json!({"status":"available","message":"Tauri build uses manual updates. Open GitHub Releases to check for and download a newer installer."});
    if let Ok(mut i)=state.inner.lock(){i.update_state=v.clone();}v
}
#[tauri::command]
fn download_update()->Result<(),String>{open::that("https://github.com/Raaniscool/MINEBRAIN-Dashboard-Releases/releases").map_err(|e|e.to_string())}
#[tauri::command]
fn install_update()->Result<(),String>{Err("Install the newer Windows installer after closing this dashboard.".into())}

#[tauri::command]
fn open_path(target:String)->Result<(),String>{open::that(target).map_err(|e|e.to_string())}

#[tauri::command]
fn export_activity_archive(state:State<AppState>)->Result<Value,String>{
    let src=activity_path(&state.data_dir);if !src.exists(){return Err("No activity archive has been created yet.".into());}
    let Some(dest)=rfd::FileDialog::new().set_file_name("MINEBRAIN-activity.ndjson").save_file() else{return Ok(json!({"canceled":true}));};
    fs::copy(&src,&dest).map_err(|e|e.to_string())?;let size=fs::metadata(&dest).map(|m|m.len()).unwrap_or(0);
    Ok(json!({"canceled":false,"path":dest.to_string_lossy(),"sizeBytes":size}))
}

#[tauri::command]
fn download_update_placeholder()->Value{json!({"status":"manual","message":"Open GitHub Releases to download the latest installer."})}

fn main() {
    let data_dir=dirs::data_local_dir().unwrap_or_else(||dirs::home_dir().unwrap_or_else(||PathBuf::from("."))).join("MINEBRAIN Dashboard");
    let state=AppState{
        inner:Arc::new(Mutex::new(Inner{
            settings:default_settings(),statuses:default_statuses(),children:HashMap::new(),
            logs:Vec::new(),telemetry:Vec::new(),activity:Vec::new(),server_started_at:None,
            update_state:json!({"status":"manual","message":"Automatic updates are not configured."})
        })),
        data_dir
    };
    tauri::Builder::default()
        .manage(state)
        .setup(|app|{
            let state=app.state::<AppState>();
            initialize(app.handle(),&state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_version,get_state,start_process,start_all,stop_process,restart_process,stop_all,
            send_server_command,save_server_properties,list_backups,create_backup,open_backup_folder,
            save_settings,check_paths,browse_folder,check_updates,download_update,install_update,
            open_path,export_activity_archive
        ])
        .run(tauri::generate_context!())
        .expect("error while running MINEBRAIN Dashboard");
}
