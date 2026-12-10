import UIKit
import Capacitor
import UserNotifications

// SwiftUI owns the window. This scene delegate only replays a notification tap
// that launched the app, as `mpgd target init capacitor --providers notifications`
// does for a game shell. Do not implement scene(_:openURLContexts:) here: it
// would take URL delivery away from App.swift's .onOpenURL.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    private weak var connectedScene: UIWindowScene?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        connectedScene = scene as? UIWindowScene
        // A killed-app tap is only in connectionOptions.notificationResponse,
        // and @capacitor/ios 9 does not read it.
        forwardColdStartNotification(connectionOptions.notificationResponse)
    }

    /// Replays a cold-start notification response once plugins have registered
    /// with Capacitor's notification router, which happens before
    /// `capacitorViewDidAppear`.
    private func forwardColdStartNotification(_ response: UNNotificationResponse?) {
        guard let response else { return }
        var token: NSObjectProtocol?
        token = NotificationCenter.default.addObserver(
            forName: .capacitorViewDidAppear,
            object: nil,
            queue: .main
        ) { _ in
            if let token {
                NotificationCenter.default.removeObserver(token)
            }
            self.deliverColdStartNotification(response)
        }
    }

    private func deliverColdStartNotification(_ response: UNNotificationResponse) {
        let center = UNUserNotificationCenter.current()
        if let delegate = center.delegate {
            delegate.userNotificationCenter?(center, didReceive: response, withCompletionHandler: {})
            return
        }
        var controllers = connectedScene?.windows.compactMap(\.rootViewController) ?? []
        while let controller = controllers.popLast() {
            if let bridgeController = controller as? CAPBridgeViewController,
               let bridge = bridgeController.bridge {
                bridge.notificationRouter.userNotificationCenter(
                    center,
                    didReceive: response,
                    withCompletionHandler: {}
                )
                return
            }
            controllers.append(contentsOf: controller.children)
        }
    }
}
