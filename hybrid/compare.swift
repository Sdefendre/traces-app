// macOS benchmark harness. Both apps run in disposable directories.
import Foundation
import CoreGraphics

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let programs = ["Traces.app/Contents/MacOS/Traces", "Traces Blood.app/Contents/MacOS/TracesBlood", "Hybrid.app/Contents/MacOS/Traces"]
func visible(_ pid: Int32) -> Bool {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return list.contains { row in
        guard row[kCGWindowOwnerPID as String] as? Int32 == pid,
              row[kCGWindowLayer as String] as? Int == 0,
              let box = row[kCGWindowBounds as String] as? [String: Double] else { return false }
        return (box["Width"] ?? 0) >= 600 && (box["Height"] ?? 0) >= 400
    }
}
func launch(_ id: Int, _ count: Int, nested: Bool = false) throws -> Double {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let vault = home.appendingPathComponent("vault")
    try FileManager.default.createDirectory(at: vault, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: home) }
    for i in 0..<count {
        let text = "# Note \(i+1)\n[[TracesDraft\((i+1)%count)]]\n" + String(repeating: "Sample synthetic Markdown. ", count: 150)
        let dir = nested ? vault.appendingPathComponent("Set\(i / 32)") : vault
        if nested && i % 32 == 0 {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        try text.write(to: dir.appendingPathComponent("TracesDraft\(i).md"), atomically: true, encoding: .utf8)
    }
    let app = Process()
    app.executableURL = root.appendingPathComponent(programs[id])
    app.currentDirectoryURL = vault
    app.environment = ["HOME":home.path,"PATH":"/usr/bin:/bin","TRACES_VAULT_DIR":vault.path,"TMPDIR":home.path + "/"]
    if id != 1 { app.arguments = ["--user-data-dir=" + home.appendingPathComponent("profile").path] }
    let start = ProcessInfo.processInfo.systemUptime
    try app.run()
    defer {
        if app.isRunning { app.terminate() }
        for _ in 0..<100 where app.isRunning { usleep(10000) }
        if app.isRunning { kill(app.processIdentifier, SIGKILL) }
        app.waitUntilExit()
    }
    while app.isRunning && ProcessInfo.processInfo.systemUptime - start < 30 {
        if visible(app.processIdentifier) {
            let duration = ProcessInfo.processInfo.systemUptime - start
            usleep(1000000)
            guard app.isRunning else { fatalError("Exited after opening window") }
            return duration * 1000
        }
        usleep(10000)
    }
    fatalError("No visible window for " + programs[id])
}
if CommandLine.arguments.contains("--smoke") {
    _ = try launch(1, 16)
    print("Native window opened")
    _ = try launch(1, 2048, nested: true)
    print("Native window opened with 2048 nested notes")
    exit(0)
}
for count in [16, 256, 2048] {
    var times = [[Double](), [Double](), [Double]()]
    for run in 0..<8 {
        for id in [run % 3, (run + 1) % 3, (run + 2) % 3] {
            let ms = try launch(id, count, nested: count == 2048)
            if run > 0 { times[id].append(ms) }
        }
    }
    for id in 0...2 {
        print("WINDOW_MS", programs[id], count, times[id].sorted()[3], times[id])
    }
}
