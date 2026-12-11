import UIKit

/// Read-only view of the stage-tagged login-flow log, with share and clear.
final class LogViewController: UIViewController {
    private let textView = UITextView()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        title = "登录日志"
        navigationItem.rightBarButtonItems = [
            UIBarButtonItem(
                barButtonSystemItem: .action, target: self, action: #selector(shareLog)),
            UIBarButtonItem(
                title: "清空", style: .plain, target: self, action: #selector(clearLog)),
        ]

        textView.isEditable = false
        textView.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        textView.textColor = .white
        textView.backgroundColor = .black
        textView.text = FlowLog.read()
        textView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(textView)
        NSLayoutConstraint.activate([
            textView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            textView.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            textView.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            textView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
        ])
    }

    @objc private func shareLog() {
        let activity = UIActivityViewController(
            activityItems: [FlowLog.read()], applicationActivities: nil)
        if let popover = activity.popoverPresentationController {
            popover.barButtonItem = navigationItem.rightBarButtonItems?.first
        }
        present(activity, animated: true)
    }

    @objc private func clearLog() {
        FlowLog.clear()
        textView.text = FlowLog.read()
    }
}
