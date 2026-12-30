use std::{fs, path::Path};

fn main() {
    // Keep the icon source-controlled as code so clean CI checkouts can build
    // without requiring a separately committed binary asset.
    let icon_dir = Path::new("icons");
    fs::create_dir_all(icon_dir).expect("create Tauri icon directory");
    let icon_path = icon_dir.join("icon.ico");
    if !icon_path.exists() {
        fs::write(&icon_path, make_icon()).expect("write generated Windows icon");
    }
    tauri_build::build()
}

fn make_icon() -> Vec<u8> {
    const W: usize = 16;
    const H: usize = 16;
    let mut out = Vec::with_capacity(6 + 16 + 40 + W * H * 4 + H * 4);

    // ICONDIR
    out.extend_from_slice(&[0, 0, 1, 0, 1, 0]);
    // One 16x16 image, 32-bit BGRA.
    out.extend_from_slice(&[W as u8, H as u8, 0, 0, 1, 0, 32, 0]);
    let image_size = (40 + W * H * 4 + H * 4) as u32;
    out.extend_from_slice(&image_size.to_le_bytes());
    out.extend_from_slice(&22u32.to_le_bytes());

    // BITMAPINFOHEADER. ICO DIB height includes the XOR and AND masks.
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(W as i32).to_le_bytes());
    out.extend_from_slice(&((H * 2) as i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&((W * H * 4) as u32).to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());

    // Simple dark-blue tile with a cyan center mark, stored bottom-up BGRA.
    for y in (0..H).rev() {
        for x in 0..W {
            let edge = x == 0 || y == 0 || x == W - 1 || y == H - 1;
            let mark = (x == 7 || x == 8) && (3..13).contains(&y);
            let (b, g, r) = if mark { (220, 190, 55) } else if edge {
                (24, 16, 11)
            } else {
                (38, 25, 17)
            };
            out.extend_from_slice(&[b, g, r, 255]);
        }
    }
    // Opaque icon: zeroed 1-bit AND mask, padded to 32-bit rows.
    out.extend(std::iter::repeat(0u8).take(H * 4));
    out
}
