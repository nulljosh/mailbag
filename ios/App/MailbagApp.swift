import SwiftUI

/// The one accent. A lighter blue in dark mode so it still reads on a dark window.
#if os(macOS)
let brandBlue = Color(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(red: 0.36, green: 0.56, blue: 0.94, alpha: 1) : NSColor(red: 0.12, green: 0.37, blue: 0.82, alpha: 1) })
#else
let brandBlue = Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.36, green: 0.56, blue: 0.94, alpha: 1) : UIColor(red: 0.12, green: 0.37, blue: 0.82, alpha: 1) })
#endif

/// Mailbag Sans for text, Mailbag Display (the SF Pro Display-style cut) for big numbers and the name, same as the landing.
/// Sizes follow the platform's text styles and scale with Dynamic Type.
extension Font {
    static func mb(_ style: Font.TextStyle, _ weight: Font.Weight = .regular) -> Font {
        .custom("Mailbag Sans", size: mbSize(style), relativeTo: style).weight(weight)
    }
    static func mbDisplay(_ size: CGFloat) -> Font { .custom("Mailbag Display", size: size) }
}

private func mbSize(_ style: Font.TextStyle) -> CGFloat {
    #if os(macOS)
    switch style { case .title: 22; case .title2: 17; case .title3: 15; case .callout: 12; case .subheadline, .footnote: 11; case .caption: 10; default: 13 }
    #else
    switch style { case .title: 28; case .title2: 22; case .title3: 20; case .callout: 16; case .subheadline: 15; case .footnote: 13; case .caption: 12; default: 17 }
    #endif
}

#if os(macOS)
/// The Mac window: how it opens the first time, and the smallest that still fits sign-in with the iCloud fields open.
let macWindowSize = CGSize(width: 760, height: 680)
let macWindowMinSize = CGSize(width: 520, height: 600)
#endif

/// Launch flags are passed as `-name YES`. A bare `-name` swallows the next argument.
func launchFlag(_ name: String) -> Bool { UserDefaults.standard.bool(forKey: name) }

/// The splash, the welcome for someone new, then sign-in or the inbox. No mail account, no inbox: whichever the session calls for. Shared by the Mac window and the iOS scene.
struct RootView: View {
    @EnvironmentObject var session: Session
    @AppStorage("hasSeenWelcome") private var hasSeenWelcome = false
    // scripted launches skip both; `-splash YES` and `-welcome YES` bring them back for a recording
    @State private var splash = !Session.shared.scripted || launchFlag("splash")
    /// `-demo YES` opens the demo once. Without this, signing out of it walked straight back in.
    @State private var demoOpened = false
    @State private var welcome = !Session.shared.scripted || launchFlag("welcome")

    var body: some View {
        Group {
            if session.token == nil, welcome, !hasSeenWelcome || launchFlag("welcome") {
                WelcomeView { welcome = false; hasSeenWelcome = true }
            } else if session.token == nil { SignInView() } else {
                #if os(macOS)
                SimpleInboxView()
                #else
                InboxView()
                #endif
            }
        }
        #if os(macOS)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        #endif
        #if DEBUG
        // `-plans YES` fills the window with the Pro screen, for a picture of it
        .overlay { if launchFlag("plans") { ProPlansView().frame(maxWidth: .infinity, maxHeight: .infinity).background(.background) } }
        #endif
        .overlay { if splash { Splash(shown: $splash) } }
        .tint(brandBlue)
        .font(.mb(.body))
        // `-dark YES` forces dark mode for screenshots
        .preferredColorScheme(launchFlag("dark") ? .dark : nil)
        // runs at launch, and again whenever the app ends up with no session
        .task(id: session.token == nil) {
            // `-demo YES` opens straight into the sample inbox, so screenshots need no taps. `-signedOut YES` shows
            // sign-in. Both run on a throwaway session (see Session.scripted) and leave the real sign-in alone.
            if launchFlag("demo"), !demoOpened { demoOpened = true; await session.demo() }
            #if os(macOS) && DEBUG
            if !session.isMacMail, launchFlag("macMail") { await session.macMail() }
            #endif
        }
    }
}

@main
struct MailbagApp: App {
    @StateObject private var session = Session.shared

    #if os(macOS)
    @NSApplicationDelegateAdaptor(MacWindow.self) private var macWindow

    // The main window belongs to MacWindow, not to a WindowGroup. See the note there.
    var body: some Scene {
        Settings { SettingsView().environmentObject(session).tint(brandBlue).font(.mb(.body)) }
    }
    #else
    init() {
        // Navigation titles are UIKit, so they get the faces here: Display for the big title, like the landing's headings.
        if let display = UIFont(name: "MailbagDisplay-Bold", size: 34), let sans = UIFont(name: "MailbagSans-Semibold", size: 17) {
            UINavigationBar.appearance().largeTitleTextAttributes = [.font: UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: display)]
            UINavigationBar.appearance().titleTextAttributes = [.font: UIFontMetrics(forTextStyle: .headline).scaledFont(for: sans)]
        }
    }

    var body: some Scene {
        WindowGroup { RootView().environmentObject(session) }
    }
    #endif
}

#if os(macOS)
/// Owns the one Mac window. A SwiftUI WindowGroup did not present its window when the app was launched without
/// being brought to the front (opened while another app had focus, or by the test runner), and bringing the app
/// forward later did not help: the app ran with no window at all. AppKit makes the window here at launch, every
/// time, and brings it back whenever the app is reopened.
@MainActor
final class MacWindow: NSObject, NSApplicationDelegate {
    private var window: NSWindow?

    func applicationDidFinishLaunching(_ notification: Notification) { show() }

    /// A Dock click or a second launch while the window is closed or minimised.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        return false
    }

    /// One window is the whole app, so closing it quits. No running-but-invisible state to get stuck in.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func show() {
        if window == nil {
            let host = NSHostingController(rootView: RootView().environmentObject(Session.shared))
            // The user resizes the window, the content never does. Letting the window follow the content (sizingOptions .preferredContentSize) crashed
            // App Review on macOS 27 when sign-in swapped to the inbox: the resize re-entered layout until AppKit threw.
            host.sizingOptions = []
            let w = NSWindow(contentViewController: host)
            w.setContentSize(macWindowSize)
            w.styleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
            w.titlebarAppearsTransparent = true
            w.titleVisibility = .hidden
            w.title = appName
            w.isReleasedWhenClosed = false
            w.contentMinSize = macWindowMinSize
            w.center()
            // reopens where and how big it was left
            if !Session.shared.scripted { w.setFrameAutosaveName("Main") }
            window = w
        }
        if window?.isMiniaturized == true { window?.deminiaturize(nil) }
        window?.makeKeyAndOrderFront(nil)
        #if DEBUG
        snapshotIfAsked()
        #endif
    }

    #if DEBUG
    /// `-shot NAME -shotDelay 8` writes NAME.png, the window drawn at 4x, into the app's temp folder.
    /// Store screenshots need retina pixels and this Mac's display is 1x.
    private func snapshotIfAsked() {
        // `-width 520 -height 600` opens the window at another size
        let width = UserDefaults.standard.double(forKey: "width"), height = UserDefaults.standard.double(forKey: "height")
        if width > 0, height > 0 { window?.setContentSize(CGSize(width: width, height: height)) }
        guard let name = UserDefaults.standard.string(forKey: "shot"), let frame = window?.contentView?.superview else { return }
        let delay = max(UserDefaults.standard.double(forKey: "shotDelay"), 1)
        // take focus just before the shot, so the window is drawn in its active colours
        DispatchQueue.main.asyncAfter(deadline: .now() + delay - 0.8) { NSApp.activate(ignoringOtherApps: true); self.window?.makeKeyAndOrderFront(nil) }
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            let size = frame.bounds.size, scale = 4
            guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width) * scale, pixelsHigh: Int(size.height) * scale,
                                             bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                             colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return }
            rep.size = size
            frame.cacheDisplay(in: frame.bounds, to: rep)
            try? rep.representation(using: .png, properties: [:])?.write(to: FileManager.default.temporaryDirectory.appendingPathComponent("\(name).png"))
        }
    }
    #endif
}
#endif
