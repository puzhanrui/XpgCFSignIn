import Foundation
import WebKit

/// Persists the login cookies and the last xpgweb page so a background
/// kill or a terminated web content process does not drop the session.
///
/// Cookies are snapshotted to a file in the app's Documents directory on
/// entering background (see KeepAlive) and restored into the web view's
/// cookie store before the first load after launch. Only the login
/// domains are kept (xpgweb / QQ); nothing else the web view ever visits
/// exists. No account identifiers, passwords or codes are stored here —
/// only the browser cookies themselves, on this device.
enum SessionStore {
    private static let fileName = "cf-signin-cookies.archive"
    private static let lastURLKey = "lastXpgURL"

    private static var fileURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(fileName)
    }

    private static let keptHosts = ["xpgweb.com", "qq.com", "ptlogin2.qq.com", "graph.qq.com"]

    static func save() {
        let store = WKWebsiteDataStore.default().httpCookieStore
        store.getAllCookies { cookies in
            let kept = cookies.filter { cookie in
                keptHosts.contains(where: { cookie.domain.contains($0) })
            }
            guard !kept.isEmpty else { return }
            // Store plain String keys: HTTPCookiePropertyKey is a struct
            // and cannot be archived as a dictionary key.
            // properties is an optional dictionary; unwrap it first, then
            // map each (key, value) pair to a plain String key.
            let props = kept.compactMap { cookie -> [String: Any]? in
                guard let properties = cookie.properties else { return nil }
                return Dictionary(uniqueKeysWithValues: properties.map {
                    ($0.key.rawValue, $0.value)
                })
            }
            guard let data = try? NSKeyedArchiver.archivedData(
                withRootObject: props, requiringSecureCoding: false)
            else { return }
            try? data.write(to: fileURL)
            FlowLog.append("session-saved", "\(kept.count) cookies")
        }
    }

    static func restore(completion: @escaping () -> Void) {
        guard let data = try? Data(contentsOf: fileURL),
              let propsList = try? NSKeyedUnarchiver.unarchivedObject(
                ofClasses: [NSArray.self, NSDictionary.self, NSString.self,
                            NSNumber.self, NSDate.self, NSURL.self],
                from: data) as? [[String: Any]],
              !propsList.isEmpty
        else {
            completion()
            return
        }
        let store = WKWebsiteDataStore.default().httpCookieStore
        let group = DispatchGroup()
        var restored = 0
        for props in propsList {
            let keyed = Dictionary(uniqueKeysWithValues: props.map {
                (HTTPCookiePropertyKey(rawValue: $0.key), $0.value)
            })
            guard let cookie = HTTPCookie(properties: keyed) else { continue }
            group.enter()
            store.setCookie(cookie) {
                restored += 1
                group.leave()
            }
        }
        group.notify(queue: .main) {
            FlowLog.append("session-restored", "\(restored) cookies")
            completion()
        }
    }

    /// Last xpgweb page (never a callback URL: its code is single-use and
    /// reloading it would fail). Used to resume where the user left off
    /// instead of always restarting at the home page.
    static func remember(url: URL?) {
        guard let url, url.scheme == "https" || url.scheme == "http",
              url.host == "www.xpgweb.com",
              !url.path.contains("callback.php"),
              !(URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.contains(where: { $0.name == "code" }) ?? false)
        else { return }
        UserDefaults.standard.set(url.absoluteString, forKey: lastURLKey)
    }

    static var lastURL: URL? {
        guard let text = UserDefaults.standard.string(forKey: lastURLKey),
              let url = URL(string: text)
        else { return nil }
        return url
    }
}
