#if os(macOS)
import SwiftUI

/// Settings (Cmd-comma): the accounts Mailbag sees, and sign out.
struct SettingsView: View {
    @EnvironmentObject var session: Session
    @AppStorage("aiSort") private var aiSort = true
    @ObservedObject private var pro = ProStore.shared
    @State private var rows: [Row] = []
    @State private var sorting = false
    @State private var sortLine = ""

    private struct Row: Identifiable {
        let name: String, detail: String, count: Int
        /// Set for a Gmail account in Mail.app mode: its address, and whether it has been signed in to.
        var gmail: (email: String, connected: Bool)?
        var id: String { name }
    }

    var body: some View {
        Form {
            Section("Accounts") {
                if session.token == nil {
                    Text("Not signed in").foregroundStyle(.secondary)
                }
                ForEach(rows) { r in
                    LabeledContent {
                        HStack(spacing: 12) {
                            Text("\(r.count) in inbox")
                            if let g = r.gmail {
                                if g.connected {
                                    Button("Disconnect") { session.forgetGmail(g.email) }
                                } else {
                                    Button("Sign in") { session.addGmail(hint: g.email) }.disabled(session.busy)
                                }
                            }
                        }
                    } label: {
                        Text(r.name)
                        Text(r.detail).font(.mb(.caption)).foregroundStyle(.secondary)
                    }
                }
                if let error = session.error { Text(error).font(.mb(.caption)).foregroundStyle(.red) }
            }
            Section {
                Toggle("Smart sorting", isOn: $aiSort.needingPro)
                ProRow()
            } footer: {
                Text("Rules sort most mail. Smart sorting is part of Mailbag Pro. For machine mail they cannot place, the sender, subject and a short preview go to a language model on our server. Mail from people is never sent. Turn this off to use rules only.")
            }
            if session.token != nil, !session.isDemo {
                Section {
                    Button(sorting ? "Sorting..." : "Sort old mail") {
                        Task {
                            sorting = true; defer { sorting = false }
                            do { sortLine = "Moved \(try await session.sortOldMail()). Nothing was deleted." } catch { sortLine = error.localizedDescription }
                        }
                    }.disabled(sorting).accessibilityIdentifier("sortold")
                } footer: {
                    Text(sortLine.isEmpty ? "Puts mail you already cleared into the right folders. Works with Gmail and Mail on this Mac." : sortLine)
                }
            }
            // The server merges the Gmail and iCloud sign-ins; Mail mode merges Mail.app's own old mailboxes here
            if let api = session.api, !session.isDemo, !session.isMacMail { MergeSection(api: api) }
            if session.isMacMail, !session.isDemo { MacMergeSection() }
            if session.token != nil {
                Section {
                    Button("Sign out", role: .destructive) { session.signOut() }
                        .accessibilityIdentifier("signout")
                }
            }
        }
        .formStyle(.grouped)
        .sheet(isPresented: $pro.showingPlans) { ProPlansView() }
        .frame(width: 440).fixedSize(horizontal: false, vertical: true)
        .task(id: [session.token ?? ""] + session.gmailTokens.keys.sorted()) { await load() }
    }

    private func load() async {
        guard session.token != nil else { rows = []; return }
        if session.isMacMail, let all = try? MacMail.accounts() {
            rows = all.map { a in
                guard a.isGmail else { return Row(name: a.name, detail: "Mail on this Mac", count: a.count) }
                let connected = session.gmailAPI(for: a.email) != nil
                return Row(name: a.name, detail: connected ? "\(a.email), signed in" : "\(a.email), needs a Gmail sign-in to be cleared", count: a.count, gmail: (a.email, connected))
            }
            return
        }
        let n = (try? await session.api?.messages().count) ?? 0
        rows = [Row(name: session.label, detail: "Signed in", count: n)]
    }
}

/// Old Mail.app mailboxes that mean one of ours. Each moves only when its own Merge button is pressed. Nothing is deleted.
struct MacMergeSection: View {
    @State private var labels: [MergeLabel] = []
    @State private var line = ""

    var body: some View {
        Group {
            if !labels.isEmpty {
                Section {
                    ForEach(labels) { label in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(label.name)
                                Text("\(label.count) goes into \(label.folder)").font(.mb(.caption)).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Merge") { merge(label) }.buttonStyle(.borderless)
                        }
                    }
                } header: {
                    Text("Merge your old folders")
                } footer: {
                    Text(line.isEmpty ? "Every message in the old mailbox moves, including mail from people. No mail is deleted. Mail keeps the empty mailbox." : line)
                }
            }
        }
        .task { reload() }
    }

    private func reload() {
        labels = (try? MacMail.mergeList()) ?? []
    }

    private func merge(_ label: MergeLabel) {
        do {
            let moved = try MacMail.merge(label)
            line = "\(moved) moved into \(label.folder). Nothing was deleted."
        } catch {
            line = error.localizedDescription
        }
        reload()
    }
}
#endif
