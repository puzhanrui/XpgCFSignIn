import UIKit
import WebKit

final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private enum Keys {
        static let startURL = "startURL"
        static let desktopMode = "desktopMode"
    }

    private static let defaultStartURL = "https://www.xpgweb.com/"
    private static let mobileUA =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 15_3 like Mac OS X) " +
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.3 Mobile/15E148 Safari/604.1"
    private static let desktopUA =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) " +
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.3 Safari/605.1.15"

    private var webView: WKWebView!
    private let progressView = UIProgressView(progressViewStyle: .bar)
    private let toolbar = UIToolbar()
    private var backItem: UIBarButtonItem!
    private var forwardItem: UIBarButtonItem!
    private var accountItem: UIBarButtonItem!
    private var progressObservation: NSKeyValueObservation?

    private var desktopMode: Bool {
        // The site is a fixed-width desktop layout (sidebar + panel) with no
        // mobile adaptation, so first launch defaults to desktop mode and
        // the whole page scales to fit the phone width.
        get {
            if UserDefaults.standard.object(forKey: Keys.desktopMode) == nil { return true }
            return UserDefaults.standard.bool(forKey: Keys.desktopMode)
        }
        set { UserDefaults.standard.set(newValue, forKey: Keys.desktopMode) }
    }

    private var startURL: URL {
        if let saved = UserDefaults.standard.string(forKey: Keys.startURL),
           let url = URL(string: saved),
           url.scheme == "http" || url.scheme == "https" {
            return url
        }
        return URL(string: Self.defaultStartURL)!
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        _ = KeepAlive.shared
        setUpWebView()
        setUpToolbar()
        setUpProgressView()
        // Restore the saved login cookies first, then resume the last page
        // instead of always restarting at the home page.
        SessionStore.restore { [weak self] in
            guard let self else { return }
            let url = SessionStore.lastURL ?? self.startURL
            FlowLog.append("login-start", "resume \(url.host ?? "")\(url.path)")
            self.webView.load(URLRequest(url: url))
        }
    }

    // MARK: - Setup

    private func setUpWebView() {
        let configuration = WKWebViewConfiguration()
        // Default (persistent) data store: cookies and local storage survive
        // relaunches, so the site login stays signed in.
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        configuration.defaultWebpagePreferences.preferredContentMode =
            desktopMode ? .desktop : .mobile

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.customUserAgent = desktopMode ? Self.desktopUA : Self.mobileUA
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.scrollView.backgroundColor = .black

        let refresh = UIRefreshControl()
        refresh.tintColor = .white
        refresh.addTarget(self, action: #selector(pullToRefresh), for: .valueChanged)
        webView.scrollView.refreshControl = refresh

        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        self.webView = webView

        progressObservation = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] _, change in
            guard let self, let value = change.newValue else { return }
            self.progressView.progress = Float(value)
            self.progressView.isHidden = value >= 1.0
        }
    }

    private func setUpToolbar() {
        toolbar.barStyle = .black
        toolbar.tintColor = .white
        toolbar.isTranslucent = false
        toolbar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(toolbar)

        backItem = UIBarButtonItem(
            image: UIImage(systemName: "chevron.left"),
            style: .plain, target: self, action: #selector(goBack))
        forwardItem = UIBarButtonItem(
            image: UIImage(systemName: "chevron.right"),
            style: .plain, target: self, action: #selector(goForward))
        let reloadItem = UIBarButtonItem(
            image: UIImage(systemName: "arrow.clockwise"),
            style: .plain, target: self, action: #selector(reloadPage))
        let homeItem = UIBarButtonItem(
            image: UIImage(systemName: "house"),
            style: .plain, target: self, action: #selector(loadStartPage))
        accountItem = UIBarButtonItem(
            image: UIImage(systemName: "person.crop.circle"),
            style: .plain, target: self, action: #selector(changeAccount))
        let menuItem = UIBarButtonItem(
            image: UIImage(systemName: "ellipsis.circle"),
            style: .plain, target: nil, action: nil)
        menuItem.menu = makeMenu()

        func spacer() -> UIBarButtonItem {
            UIBarButtonItem(barButtonSystemItem: .flexibleSpace, target: nil, action: nil)
        }
        toolbar.items = [
            backItem, spacer(), forwardItem, spacer(), reloadItem, spacer(),
            homeItem, spacer(), accountItem, spacer(), menuItem,
        ]

        NSLayoutConstraint.activate([
            toolbar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            toolbar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            toolbar.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: toolbar.topAnchor),
        ])
        updateNavigationButtons()
    }

    private func setUpProgressView() {
        progressView.progressTintColor = .systemOrange
        progressView.trackTintColor = .clear
        progressView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(progressView)
        NSLayoutConstraint.activate([
            progressView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            progressView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progressView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            progressView.heightAnchor.constraint(equalToConstant: 2),
        ])
    }

    private func makeMenu() -> UIMenu {
        let toggleTitle = desktopMode ? "切换到手机版" : "切换到桌面版"
        let toggle = UIAction(title: toggleTitle, image: UIImage(systemName: "display")) { [weak self] _ in
            self?.toggleDesktopMode()
        }
        let editStart = UIAction(title: "修改起始网址", image: UIImage(systemName: "link")) { [weak self] _ in
            self?.editStartURL()
        }
        let openSafari = UIAction(title: "在 Safari 打开", image: UIImage(systemName: "safari")) { [weak self] _ in
            guard let url = self?.webView.url else { return }
            UIApplication.shared.open(url)
        }
        let showLog = UIAction(title: "查看登录日志", image: UIImage(systemName: "list.bullet")) { [weak self] _ in
            guard let self else { return }
            let log = UINavigationController(rootViewController: LogViewController())
            self.present(log, animated: true)
        }
        let keepAlive = UIAction(
            title: "后台保活", image: UIImage(systemName: "moon.zzz"),
            state: KeepAlive.shared.isEnabled ? .on : .off
        ) { [weak self] _ in
            KeepAlive.shared.isEnabled.toggle()
            FlowLog.append("keepalive", "toggled \(KeepAlive.shared.isEnabled)")
            // Rebuild the menu so the checkmark matches the new state.
            self?.toolbar.items?.last?.menu = self?.makeMenu()
        }
        return UIMenu(children: [toggle, editStart, openSafari, showLog, keepAlive])
    }

    // MARK: - Actions

    @objc private func goBack() { webView.goBack() }
    @objc private func goForward() { webView.goForward() }
    @objc private func reloadPage() { webView.reload() }
    @objc private func pullToRefresh() { webView.reload() }

    @objc private func loadStartPage() {
        FlowLog.append("login-start", startURL.host ?? "")
        webView.load(URLRequest(url: startURL))
    }

    private func toggleDesktopMode() {
        desktopMode.toggle()
        webView.customUserAgent = desktopMode ? Self.desktopUA : Self.mobileUA
        // Rebuild the menu so its title matches the new mode.
        toolbar.items?.last?.menu = makeMenu()
        webView.reload()
    }

    private func editStartURL() {
        let alert = UIAlertController(
            title: "修改起始网址",
            message: "把你的签到链接粘贴进来，只保存在本机，不会上传。",
            preferredStyle: .alert)
        alert.addTextField { field in
            field.text = self.startURL.absoluteString
            field.keyboardType = .URL
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
            field.clearButtonMode = .whileEditing
        }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        alert.addAction(UIAlertAction(title: "保存并打开", style: .default) { [weak self] _ in
            guard let self,
                  let text = alert.textFields?.first?.text?
                      .trimmingCharacters(in: .whitespacesAndNewlines),
                  let url = URL(string: text),
                  url.scheme == "http" || url.scheme == "https" else { return }
            UserDefaults.standard.set(text, forKey: Keys.startURL)
            self.webView.load(URLRequest(url: url))
        })
        present(alert, animated: true)
    }

    /// Dedicated change-account entry: the site's own 更换账号 button only
    /// exists on its 绑定大区 page and its login flow is JS-driven, so the
    /// shell also offers a guaranteed way back to a fresh login.
    @objc private func changeAccount() {
        let sheet = UIAlertController(
            title: "更换账号",
            message: "选一种方式换到另一个账号登录。",
            preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(
            title: "打开网站的「更换账号」", style: .default
        ) { [weak self] _ in
            // Lands on the site page that carries its red 更换账号 button.
            self?.loadStartPage()
        })
        sheet.addAction(UIAlertAction(
            title: "清除当前登录，重新登录新账号", style: .destructive
        ) { [weak self] _ in
            self?.confirmClearLogin()
        })
        sheet.addAction(UIAlertAction(
            title: "粘贴新账号的链接", style: .default
        ) { [weak self] _ in
            self?.editStartURL()
        })
        sheet.addAction(UIAlertAction(title: "取消", style: .cancel))
        if let popover = sheet.popoverPresentationController {
            popover.barButtonItem = accountItem
        }
        present(sheet, animated: true)
    }

    private func confirmClearLogin() {
        let alert = UIAlertController(
            title: "清除当前登录？",
            message: "会清掉这个 App 里保存的登录状态和起始链接，然后回到网站首页重新登录新账号。",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel))
        alert.addAction(UIAlertAction(title: "清除并重新登录", style: .destructive) { [weak self] _ in
            guard let self else { return }
            UserDefaults.standard.removeObject(forKey: Keys.startURL)
            let types = WKWebsiteDataStore.allWebsiteDataTypes()
            WKWebsiteDataStore.default().removeData(
                ofTypes: types, modifiedSince: .distantPast
            ) { [weak self] in
                guard let self else { return }
                // Root page, not the saved link: a saved link can carry the
                // old account's code and would sign the old account back in.
                self.webView.load(URLRequest(url: URL(string: Self.defaultStartURL)!))
            }
        })
        present(alert, animated: true)
    }

    private func updateNavigationButtons() {
        backItem?.isEnabled = webView?.canGoBack ?? false
        forwardItem?.isEnabled = webView?.canGoForward ?? false
    }

    // MARK: - WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""
        let webSchemes: Set<String> = ["http", "https", "about", "blob", "data", "javascript"]
        if !webSchemes.contains(scheme) {
            // Login must stay inside this web view. The QQ one-click page
            // links out with an app scheme (mqqapi/qq); opening QQ hands
            // the OAuth callback to Safari instead, and the shell never
            // receives the login, so the user loops back to the login page.
            // Block the jump and keep the user on the in-webview QQ login
            // (password / QR), which returns to the site in this web view.
            FlowLog.append("login-app-jump-blocked", "\(scheme)://\(url.host ?? "")")
            showLoginKeptInAppAlert()
            decisionHandler(.cancel)
            return
        }
        if let rewritten = Self.pcLoginURL(for: url) {
            FlowLog.append("login-rewrite-pc", "\(url.host ?? "")\(url.path)")
            webView.load(URLRequest(url: rewritten))
            decisionHandler(.cancel)
            return
        }
        if url.host == "www.xpgweb.com", url.path.contains("callback.php") {
            let hasCode = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.contains(where: { $0.name == "code" }) ?? false
            FlowLog.append("login-callback", "code=\(hasCode ? "yes" : "no")")
        }
        decisionHandler(.allow)
    }

    /// QQ serves its mobile one-click login (which jumps out to the QQ app)
    /// when the authorize request says display=mobile, or when it arrives
    /// via openmobile.qq.com. Rewrite it to the PC authorize page, whose
    /// password / QR login completes inside the web view and whose callback
    /// returns to the site in this same web view.
    private static func pcLoginURL(for url: URL) -> URL? {
        guard let host = url.host?.lowercased(),
              host == "graph.qq.com" || host == "openmobile.qq.com",
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else { return nil }
        var items = components.queryItems ?? []
        let display = items.first(where: { $0.name == "display" })?.value
        guard host == "openmobile.qq.com" || display == "mobile" else { return nil }
        if host == "openmobile.qq.com" {
            components.host = "graph.qq.com"
            components.path = "/oauth2.0/show"
            if !items.contains(where: { $0.name == "which" }) {
                items.append(URLQueryItem(name: "which", value: "Login"))
            }
        }
        items.removeAll(where: { $0.name == "display" })
        items.append(URLQueryItem(name: "display", value: "pc"))
        components.queryItems = items
        return components.url
    }

    private func showLoginKeptInAppAlert() {
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(
            title: "请在 App 内完成登录",
            message: "已拦截跳 QQ / 微信 App 的登录：跳出去后授权结果回不到这个 App，会一直停在登录页。请在网页里用账号密码或扫码登录。",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "知道了", style: .default))
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        updateNavigationButtons()
        SessionStore.remember(url: webView.url)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // iOS killed the web content process while backgrounded (or under
        // memory pressure): reload the current page instead of dropping
        // back to the home page. Login cookies are in the data store, so
        // the reload lands back in the logged-in session.
        FlowLog.append("keepalive", "web content process terminated, reloading")
        if let url = webView.url {
            webView.load(URLRequest(url: url))
        } else {
            loadStartPage()
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.scrollView.refreshControl?.endRefreshing()
        updateNavigationButtons()
        if let url = webView.url {
            FlowLog.append("login-page-loaded", "\(url.host ?? "")\(url.path)")
            SessionStore.remember(url: url)
            if url.host == "www.xpgweb.com" { SessionStore.save() }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        webView.scrollView.refreshControl?.endRefreshing()
        updateNavigationButtons()
        FlowLog.append("login-nav-failed", (error as NSError).localizedDescription)
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        webView.scrollView.refreshControl?.endRefreshing()
        updateNavigationButtons()
    }

    // MARK: - WKUIDelegate

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        // target=_blank links load in this same web view instead of vanishing.
        if navigationAction.targetFrame == nil {
            webView.load(navigationAction.request)
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in
            completionHandler(alert.textFields?.first?.text)
        })
        present(alert, animated: true)
    }
}
