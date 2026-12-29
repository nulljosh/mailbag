#if os(macOS)
import SwiftUI

/// White in light mode, the system dark in dark mode.
let paper = Color(nsColor: .textBackgroundColor)

/// The whole Mac app: how much mail there is, one button, and the mail still to do. Nothing is deleted.
struct SimpleInboxView: View {
    @EnvironmentObject var session: Session
    @AppStorage("aiSort") private var aiSort = true
    @ObservedObject private var pro = ProStore.shared
    @State private var count: Int?
    /// Debt, legal and government mail. Clear inbox leaves it; it is archived from here once dealt with.
    @State private var needing: [Message] = []
    /// The to-do list: inbox mail not yet filed, archived or replied to, mail that needs the user first.
    @State private var todo: [Todo] = []
    /// The row being filed or archived on its own.
    @State private var ticking: String?
    @State private var busy = false
    @State private var line = ""
    @State private var failed = false
    /// Mail in Gmail accounts that Mail.app shows but nobody has signed in to yet.
    @State private var gmailLeft = 0
    /// The unconnected Gmail address to offer in Google's chooser, if there is one.
    @State private var gmailToConnect: String?
    @State private var clearAfterSignIn = false
    @State private var showingMailboxes = false
    @State private var autoClear = launchFlag("clear")
    @State private var autoSortOld = launchFlag("sortOld")

    /// How many the user's own sender rules keep in the inbox, not counting mail that needs the user.
    @State private var kept = 0
    /// Clear inbox has nothing to move: all that is left is kept by a rule or needs the user.
    private var onlyKept: Bool { kept > 0 && count == needing.count + kept }

    /// Mail.app cannot move Gmail, so once the rest is clear the button becomes the Gmail sign-in.
    private var needsGmail: Bool { (count == 0 || onlyKept) && gmailLeft > 0 }
    private var isZero: Bool { count == 0 && gmailLeft == 0 }
    /// Everything else is clear and only mail that needs the user is left.
    private var needsYou: Bool { !needing.isEmpty && count == needing.count }
    /// The ones on screen. Only these are archived, so nothing goes unseen.
    private var shown: [Message] { Array(needing.prefix(3)) }

    /// The needs-you screen has its own short list, so the full one stays off there.
    private var showsList: Bool { !failed && !needsYou && !todo.isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            headline.frame(height: showsList ? 80 : 150)
            Text(caption)
                .font(isZero ? .mb(.title, .semibold) : .mb(.title2))
                .foregroundStyle(isZero ? AnyShapeStyle(.primary) : AnyShapeStyle(.secondary))
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("caption")
            action.padding(.top, showsList ? 16 : 28)
            if showsList { todoList.padding(.top, 16) }
            if !line.isEmpty {
                Text(line)
                    .font(.mb(.callout)).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 20)
                    .accessibilityIdentifier("result")
            }
        }
        .padding(.horizontal, 48).padding(.top, 52).padding(.bottom, 56)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(paper.ignoresSafeArea())
        .overlay(alignment: .bottomTrailing) {
            SettingsLink { Image(systemName: "gearshape").font(.title3) }
                .buttonStyle(.plain).foregroundStyle(.secondary).help("Settings")
                .accessibilityLabel("Settings").accessibilityIdentifier("settings")
                .padding(18)
        }
        .overlay(alignment: .bottomLeading) {
            if session.isMacMail {
                Button { showingMailboxes = true } label: { Image(systemName: "tray.2").font(.title3) }
                    .buttonStyle(.plain).foregroundStyle(.secondary).help("Smart mailboxes")
                    .accessibilityLabel("Smart mailboxes").accessibilityIdentifier("smart-mailboxes")
                    .disabled(busy || ticking != nil)
                    .padding(18)
            }
        }
        .sheet(isPresented: $showingMailboxes) { SmartMailboxView() }
        // Cmd-R checks again without a visible control
        .background(Button("Check again") { Task { await load() } }.keyboardShortcut("r").opacity(0).accessibilityHidden(true))
        .task(id: session.token) { await load() }
        .onChange(of: aiSort) { Task { await load() } }
        .onChange(of: pro.isPro) { Task { await load() } }
        .onChange(of: session.gmailTokens) { Task { await load() } }
        // Mail is only read when you look: on launch and whenever the app comes forward.
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            if !busy, !session.busy { Task { await load() } }
        }
    }

    @ViewBuilder private var headline: some View {
        if failed {
            Image(systemName: "wifi.exclamationmark").font(.system(size: 64, weight: .medium)).foregroundStyle(.secondary)
        } else if count == nil {
            ProgressView().controlSize(.large)
        } else if isZero {
            Image(systemName: "checkmark.circle.fill").font(.system(size: 96, weight: .medium)).foregroundStyle(brandBlue)
                .accessibilityIdentifier("zero")
        } else {
            Text("\((count ?? 0) + (needsYou ? 0 : gmailLeft))")
                .font(.mbDisplay(showsList ? 64 : 124))
                .contentTransition(.numericText())
                .accessibilityIdentifier("count")
        }
    }

    private var caption: String {
        if failed { return "Could not reach your mail." }
        if count == nil { return "Checking your mail" }
        if isZero { return session.isDemo ? "Demo inbox zero" : "Inbox zero" }
        if session.isDemo { return "in the demo inbox" }
        if needsYou { return "left that may need you" }
        return needsGmail && !onlyKept ? "left in Gmail" : "in your inbox"
    }

    @ViewBuilder private var action: some View {
        if failed {
            bigButton("Try again") { Task { await load() } }
        } else if needsYou {
            VStack(spacing: 10) {
                ForEach(shown) { m in
                    VStack(spacing: 2) {
                        Text(m.sender).font(.mb(.body, .semibold)).lineLimit(1)
                        Text(m.subject ?? "(no subject)").foregroundStyle(.secondary).lineLimit(1)
                        HStack(spacing: 16) {
                            if m.link != nil || session.isMacMail {
                                Button("Open in your mail") { open(m) }.buttonStyle(.link)
                            }
                            if let reply = m.replyLink { Link("Write a reply", destination: reply) }
                        }
                    }
                }
                // not the default button: Return right after Clear inbox must not archive these unread
                Button(busy ? "Archiving..." : "Done, archive \(shown.count == 1 ? "it" : "these \(shown.count)")") {
                    let done = Set(shown.map(\.id))
                    Task { await clear(done: done) }
                }
                .controlSize(.large).disabled(busy).padding(.top, 8).accessibilityIdentifier("archive-done")
                if gmailLeft > 0 {
                    Button("Sign in to Gmail") { clearAfterSignIn = true; session.addGmail(hint: gmailToConnect) }
                        .buttonStyle(.link).disabled(session.busy)
                }
            }
        } else if needsGmail {
            bigButton("Sign in to Gmail") { clearAfterSignIn = true; session.addGmail(hint: gmailToConnect) }
                .disabled(session.busy)
                .accessibilityIdentifier("gmail")
        } else if isZero {
            VStack(spacing: 10) {
                Button("Check again") { Task { await load() } }.buttonStyle(.link).accessibilityIdentifier("again")
                // a Gmail account with an empty inbox still needs its sign-in before the next mail can be cleared
                if let gmailToConnect {
                    Button("Connect \(gmailToConnect)") { session.addGmail(hint: gmailToConnect) }
                        .buttonStyle(.link).disabled(session.busy).accessibilityIdentifier("connect")
                }
            }
        } else {
            bigButton(busy ? "Clearing..." : "Clear inbox") { Task { await clear() } }
                .disabled(busy || ticking != nil || count == nil || onlyKept)
                .accessibilityIdentifier("clear")
        }
    }

    private var todoList: some View {
        ScrollView {
            LazyVStack(spacing: 8) {
                ForEach(todo) { item in
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.message.sender).font(.mb(.body, .semibold)).lineLimit(1)
                            Text(item.message.subject ?? "(no subject)").foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                        Button(item.message.folder == nil ? "Archive" : "File") { Task { await tick(item) } }
                            .help(item.message.folder.map { "File to \($0)" } ?? "Move to your archive")
                            .disabled(busy || ticking != nil)
                        Menu {
                            SenderRulePicker(from: item.message.from) { Task { await load() } }
                        } label: { Image(systemName: "ellipsis.circle") }
                            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                            .help("Sender rule").accessibilityLabel("Sender rule")
                            .disabled(busy || ticking != nil)
                    }
                }
            }
        }
    }

    private func bigButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).font(.mb(.title3, .semibold)).frame(width: 260, height: 32) }
            .controlSize(.extraLarge).buttonStyle(.borderedProminent)
            .keyboardShortcut(.defaultAction)
    }

    /// Shows mail that needs the user where it can be answered: its web page, or Mail on this Mac.
    private func open(_ m: Message) {
        if let link = m.link { NSWorkspace.shared.open(link); return }
        do { try MacMail.open(m.id) } catch { line = error.localizedDescription }
    }

    /// One place mail comes from. `api` is nil for Mail.app itself, which is moved over Apple Events.
    private struct Source { let api: API?; let messages: [Message] }

    /// One row of the to-do list, with the place it came from so it can be moved on its own.
    private struct Todo: Identifiable { let api: API?; let message: Message; var id: String { message.id } }

    private func show(_ sources: [Source]) {
        let rows = sources.flatMap { source in source.messages.map { Todo(api: source.api, message: $0) } }
        count = rows.count
        needing = rows.map(\.message).filter { $0.needsYou == true }
        kept = rows.filter { $0.message.kept == true && $0.message.needsYou != true }.count
        todo = rows.filter { $0.message.needsYou == true } + rows.filter { $0.message.needsYou != true && $0.message.isToDo }
    }

    /// Files or archives one row. It leaves the list only if it really moved.
    private func tick(_ item: Todo) async {
        ticking = item.id; defer { ticking = nil }
        do {
            let (filed, archived) = try await clear(Source(api: item.api, messages: [item.message]), done: [item.id])
            guard filed + archived > 0 else { line = "Could not move that one."; return }
            withAnimation {
                todo.removeAll { $0.id == item.id }
                needing.removeAll { $0.id == item.id }
                count = count.map { $0 - 1 }
                if item.message.kept == true, item.message.needsYou != true { kept -= 1 }
            }
            line = ""
        } catch { line = error.localizedDescription }
    }

    /// Every inbox this window covers. In Mail.app mode that is Mail's own non-Gmail accounts plus each
    /// Gmail account that has been signed in to; otherwise the one signed-in account.
    private func sources() async throws -> [Source] {
        guard let api = session.api else { return [] }
        if session.isMacMail {
            var out: [Source] = []
            let items = try MacMail.inbox()
            if !items.isEmpty { out.append(Source(api: nil, messages: try await sortInMailMode(items))) }
            var unconnected: [(email: String, count: Int)] = []
            for account in try MacMail.accounts() where account.isGmail {
                guard let gmail = session.gmailAPI(for: account.email) else { unconnected.append((account.email, account.count)); continue }
                do {
                    let messages = try await gmail.messages()
                    if !messages.isEmpty { out.append(Source(api: gmail, messages: messages)) }
                } catch let error as APIError where error.message.hasPrefix("Session expired") {
                    // that Gmail sign-in ran out: drop it and offer the sign-in again, the rest still works
                    session.forgetGmail(account.email)
                    unconnected.append((account.email, account.count))
                }
            }
            gmailLeft = unconnected.map(\.count).reduce(0, +)
            gmailToConnect = gmailToOffer(unconnected)
            return out
        }
        gmailLeft = 0; gmailToConnect = nil
        let messages = try await api.messages()
        return messages.isEmpty ? [] : [Source(api: api, messages: messages)]
    }

    /// The Mail.app session only exists to call /api/sort and holds no mailbox, so when it runs out get a new one.
    private func sortInMailMode(_ items: [MailItem]) async throws -> [Message] {
        do { return try await session.api?.sort(items) ?? [] } catch let error as APIError where error.message.hasPrefix("Session expired") {
            await session.macMail()
            guard let api = session.api else { throw error }
            return try await api.sort(items)
        }
    }

    private func load() async {
        do {
            let found = try await sources()
            withAnimation { show(found) }
            if failed { line = "" }
            failed = false
        } catch {
            // a newer load replaced this one (the session changed mid-flight): not an error
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            if error.localizedDescription.hasPrefix("Session expired") { session.signOut(); return }
            failed = true; line = error.localizedDescription; return
        }
        // `-sortOld YES`: the Settings button, without the click
        if autoSortOld {
            autoSortOld = false
            do { line = "Moved \(try await session.sortOldMail()). Nothing was deleted." } catch { line = error.localizedDescription }
        }
        // `-clear YES`, or arriving from "Sign in to Gmail": an empty inbox was already asked for, so finish the job.
        if (count ?? 0) > 0, autoClear || clearAfterSignIn {
            autoClear = false; clearAfterSignIn = false
            await clear()
        }
    }

    /// `done` holds the ids of mail that needed the user and has been dealt with.
    private func clear(done: Set<String> = []) async {
        busy = true; defer { busy = false }
        var filed = 0, archived = 0
        do {
            // Gmail hands over 30 at a time, so go round again until a pass moves nothing.
            for _ in 0..<5 {
                var moved = 0
                for source in try await sources() {
                    let (f, a) = try await clear(source, done: done)
                    filed += f; archived += a; moved += f + a
                }
                // ponytail: the demo inbox is fixed sample mail on the server, so one pass is all there is
                if moved == 0 || session.isDemo { break }
            }
            let after: [Source] = session.isDemo ? [] : try await sources()
            withAnimation { show(after); failed = false }
            line = "Filed \(filed), archived \(archived). Nothing was deleted."
        } catch { line = error.localizedDescription }
    }

    /// Files what has a folder and archives the rest, except mail that still needs the user or that a sender rule keeps.
    /// Returns how many of each actually moved.
    private func clear(_ source: Source, done: Set<String>) async throws -> (filed: Int, archived: Int) {
        let messages = source.messages.filter { ($0.needsYou != true && $0.kept != true) || done.contains($0.id) }
        let folderMail = messages.filter { $0.folder != nil }
        let people = messages.filter { $0.folder == nil }
        guard let api = source.api else {
            return try MacMail.clear(messages)
        }
        let filed = folderMail.isEmpty ? 0 : try await api.organize(folderMail).total
        for m in people { try await api.perform(.archive, on: m) }
        return (filed, people.count)
    }
}

/// The Gmail account to offer for sign-in: the first unconnected one that has mail waiting, else the first unconnected.
func gmailToOffer(_ unconnected: [(email: String, count: Int)]) -> String? {
    (unconnected.first { $0.count > 0 } ?? unconnected.first)?.email
}
#endif
