import SwiftUI

@main
struct MailbagWatchApp: App {
    var body: some Scene {
        WindowGroup {
            GlanceView(title: "Mailbag", empty: "Open Mailbag on your iPhone to see your inbox here.", tint: .blue)
        }
    }
}
