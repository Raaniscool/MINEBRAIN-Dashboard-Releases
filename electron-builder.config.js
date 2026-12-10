"use strict";

// Public repository used only for signed dashboard release metadata and binaries.
// The private MinecraftAI source repository is never used as an update feed.
const owner = "Raaniscool";
const repo = "MINEBRAIN-Dashboard-Releases";

module.exports = {
  appId: "com.minebrain.dashboard",
  productName: "MINEBRAIN Dashboard",
  directories: { output: "dist" },
  files: ["**/*", "!test/**/*", "!scripts/**/*", "!integration/**/*", "!README.md", "!dist/**/*"],
  win: {
    target: ["nsis", "portable"],
    artifactName: "MINEBRAIN-Dashboard-${version}-${arch}.${ext}"
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true
  },
  portable: { artifactName: "MINEBRAIN-Dashboard-${version}-Portable.${ext}" },
  publish: [{ provider: "github", owner, repo, releaseType: "release" }]
};
