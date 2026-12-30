import SwiftUI

/// The name on the store listing, read from the bundle so a rename never touches the views.
let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Mail"

private let pitch = "Machine mail goes into its own folders. People go to your archive. Nothing is deleted unless you press Trash, and nothing moves until you press a button."
private let aiNote = "To sort machine mail the rules cannot place, its sender, subject and a short preview go to a language model on our server. Mail from people is never sent. You can turn that off in Settings."

struct SignInView: View {
    @EnvironmentObject var session: Session
    /// Which app-password form is open: "", "iCloud", "Gmail" or "Other".
    @State private var imap = ""
    @State private var email = ""
    @State private var appPassword = ""
    @State private var server = ""

    private func toggle(_ provider: String) { withAnimation { imap = imap == provider ? "" : provider } }

    /// Yahoo, AOL, Fastmail, Zoho, GMX and most mail on your own domain.
    @ViewBuilder private var otherFields: some View {
        TextField("you@example.com", text: $email)
            .textContentType(.emailAddress)
            #if os(iOS)
            .keyboardType(.emailAddress).textInputAutocapitalization(.never)
            #endif
        SecureField("App password", text: $appPassword)
        TextField("Mail server, only if asked", text: $server)
            .autocorrectionDisabled()
            #if os(iOS)
            .keyboardType(.URL).textInputAutocapitalization(.never)
            #endif
        Text("Works with Yahoo, AOL, Fastmail, Zoho, GMX and most other mail. If your provider makes app passwords, use one of those and not your real password.")
            .font(.mb(.footnote)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        Button("Sign in") { Task { await session.imap(email: email, appPassword: appPassword, server: server) } }
            .disabled(email.isEmpty || appPassword.isEmpty)
    }

    @ViewBuilder private var imapFields: some View {
        let gmail = imap == "Gmail"
        TextField(gmail ? "you@gmail.com" : "you@icloud.com", text: $email)
            .textContentType(.emailAddress)
            #if os(iOS)
            .keyboardType(.emailAddress).textInputAutocapitalization(.never)
            #endif
        // Straight to the page that makes the password, not to an article about it.
        Link(gmail ? "Make a password at Google" : "Make a password at Apple",
             destination: URL(string: gmail ? "https://myaccount.google.com/apppasswords" : "https://account.apple.com/account/manage")!)
        Text(gmail ? "Google makes a password just for Mailbag. Copy it and paste it here. It needs 2-Step Verification to be on."
                   : "Apple makes a password just for Mailbag. There: Sign-In and Security, App-Specific Passwords, then the plus. Copy it and paste it here.")
            .font(.mb(.footnote)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        SecureField(gmail ? "The password from Google" : "The password from Apple", text: $appPassword)
        Button("Sign in to \(imap)") { Task { await session.icloud(email: email, appPassword: appPassword, gmail: gmail) } }
            .disabled(email.isEmpty || appPassword.isEmpty)
    }

    #if os(macOS)
    var body: some View {
        VStack(spacing: 0) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 96, height: 96)
                .accessibilityHidden(true)
            Text(appName).font(.mbDisplay(40)).tracking(-1).padding(.top, 10)
            Text("Connect a mail account to start.").font(.mb(.title3)).foregroundStyle(.secondary).padding(.top, 4)

            VStack(spacing: 10) {
                wide("Continue with Gmail", prominent: true) { session.gmail() }
                wide("Continue with iCloud Mail") { toggle("iCloud") }
                if imap == "iCloud" {
                    VStack(spacing: 8) { imapFields }.textFieldStyle(.roundedBorder).frame(width: 260).padding(.vertical, 4)
                }
                wide("Continue with other email") { toggle("Other") }
                if imap == "Other" {
                    VStack(spacing: 8) { otherFields }.textFieldStyle(.roundedBorder).frame(width: 260).padding(.vertical, 4)
                }
                wide("Use Mail on this Mac") { Task { await session.macMail() } }
            }
            .padding(.top, 28)

            Button("Try the demo inbox") { Task { await session.demo() } }
                .buttonStyle(.link).padding(.top, 16)
                .accessibilityIdentifier("demo")

            if let error = session.error {
                Text(error).font(.mb(.callout)).foregroundStyle(.red).multilineTextAlignment(.center).padding(.top, 14)
            }
            Text(pitch + " " + aiNote)
                .font(.mb(.footnote)).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 24)
        }
        .padding(.horizontal, 48).padding(.top, 44).padding(.bottom, 36)
        .frame(width: 440)
        .background(paper.ignoresSafeArea())
        .fixedSize(horizontal: false, vertical: true)
        .disabled(session.busy)
        .overlay { if session.busy { ProgressView() } }
    }

    private func wide(_ title: String, prominent: Bool = false, action: @escaping () -> Void) -> some View {
        let label = Text(title).font(.mb(.body, prominent ? .semibold : .regular)).frame(width: 236, height: 22)
        return Group {
            if prominent {
                Button(action: action) { label }.buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction)
            } else {
                Button(action: action) { label }.buttonStyle(.bordered)
            }
        }
        .controlSize(.large)
    }
    #else
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(pitch).foregroundStyle(.secondary)
                }
                Section("Connect a mail account to start") {
                    // ponytail: Gmail on iPhone and iPad signs in with an app password over IMAP, so it never
                    // meets Google's "unverified app" screen. Back to session.gmail() once the OAuth app is verified.
                    Button("Continue with Gmail") { toggle("Gmail") }
                    if imap == "Gmail" { imapFields }
                    Button("Continue with iCloud Mail") { toggle("iCloud") }
                    if imap == "iCloud" { imapFields }
                    Button("Continue with other email") { toggle("Other") }
                    if imap == "Other" { otherFields }
                }
                Section {
                    Button("Try the demo inbox") { Task { await session.demo() } }
                } footer: {
                    Text("Sample mail. No account needed and nothing real is touched.")
                }
                Section {} footer: {
                    Text(aiNote.replacingOccurrences(of: "in Settings", with: "from the menu in the inbox"))
                }
                if let error = session.error {
                    Section { Text(error).foregroundStyle(.red) }
                }
            }
            .formStyle(.grouped)
            .disabled(session.busy)
            .overlay { if session.busy { ProgressView() } }
            .navigationTitle(appName)
        }
    }
    #endif
}
