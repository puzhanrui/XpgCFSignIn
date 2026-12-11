import Foundation

/// Stage-tagged login-flow log, kept on-device so a failed login run can
/// name the exact stage where it stopped. Never records account identifiers,
/// passwords, codes or tokens: only stage names, hosts, paths and whether a
/// callback carried a code.
enum FlowLog {
    private static let fileName = "cf-signin-flow.log"
    private static let maxLines = 300

    static var fileURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(fileName)
    }

    static func append(_ stage: String, _ detail: String = "") {
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        let line = "[\(formatter.string(from: Date()))][\(stage)] \(detail)"
        NSLog("%@", line)
        let url = fileURL
        var lines = (try? String(contentsOf: url))?.components(separatedBy: .newlines) ?? []
        lines.append(line)
        if lines.count > maxLines {
            lines.removeFirst(lines.count - maxLines)
        }
        try? lines.joined(separator: "\n").write(to: url, atomically: true, encoding: .utf8)
    }

    static func read() -> String {
        (try? String(contentsOf: fileURL)) ?? "（暂无登录日志）"
    }

    static func clear() {
        try? FileManager.default.removeItem(at: fileURL)
    }
}
