import SwiftUI

struct InboxView: View {
    @EnvironmentObject var session: Session
    @State private var messages: [Message] = []
    @State private var loaded = false
    @State private var error: String?
    @State private var note: String?
    @State private var filing = false
    @AppStorage("aiSort") private var aiSort = true
    @ObservedObject private var pro = ProStore.shared

    private var filable: [Message] { messages.filter { $0.folder != nil } }
    private var needing: [Message] { messages.filter { $0.needsYou == true } }
    private var staying: [Message] { messages.filter { $0.folder == nil && $0.needsYou != true } }
    /// What Clear inbox archives: everyone who stays, except senders the user's own rule keeps.
    private var people: [Message] { staying.filter { $0.kept != true } }
    /// What the list shows. Clear inbox and File everything still cover replied mail.
    private var todo: [Message] { messages.filter(\.isToDo) }

    var body: some View {
        NavigationStack {
            List {
                if let error { Text(error).foregroundStyle(.red) }
                if let note { Text(note).font(.mb(.footnote)).foregroundStyle(.secondary) }
                if loaded && messages.isEmpty {
                    Text("Inbox is clean. Nothing to triage.").foregroundStyle(.secondary)
                }
                if !messages.isEmpty && todo.isEmpty {
                    Text("You have replied to everything here.").foregroundStyle(.secondary)
                }
                if !needing.isEmpty { Section("Needs you (\(needing.count))") { ForEach(needing) { row($0) } } }
                let repeats = repeatSenders(messages)
                if !repeats.isEmpty {
                    Section("Repeat senders") {
                        ForEach(repeats, id: \.domain) { sender in
                            HStack {
                                Text("\(sender.domain) (\(sender.messages.count))")
                                Spacer()
                                Button("Unsubscribe all") { Task { for m in sender.messages { await run(.unsubscribe, m) } } }
                                    .buttonStyle(.borderless)
                            }
                        }
                    }
                }
                ForEach(allFolders, id: \.self) { folder in
                    let inBox = todo.filter { $0.folder == folder }
                    if !inBox.isEmpty { Section("\(folder) (\(inBox.count))") { ForEach(inBox) { row($0) } } }
                }
                let open = staying.filter(\.isToDo)
                if !open.isEmpty { Section("Stays in your inbox (\(open.count))") { ForEach(open) { row($0) } } }
                if let api = session.api, !session.isDemo { MergeSection(api: api) }
            }
            .refreshable { await load() }
            #if os(iOS)
            .onChange(of: messages) { WatchLink.shared.send(inbox: messages) }
            #endif
            .navigationTitle("Inbox")
            .toolbar {
                Button(filing ? "Clearing..." : "Clear inbox") { Task { await clearAll() } }
                    .disabled((filable.isEmpty && people.isEmpty) || filing)
                Button(filing ? "Filing..." : "File everything") { Task { await fileAll() } }
                    .disabled(filable.isEmpty || filing)
                Menu {
                    Toggle("Smart sorting", isOn: $aiSort.needingPro)
                    if pro.isPro { Label("You have \(pro.plan.name)", systemImage: "checkmark.seal.fill") } else {
                        Button("Get \(pro.plan.name)", systemImage: pro.plan.symbol) { pro.showingPlans = true }.accessibilityIdentifier("get-pro")
                    }
                    Button("Refresh") { Task { await load() } }
                    Button("Sign out", role: .destructive) { session.signOut() }
                } label: { Label("More", systemImage: "ellipsis.circle") }
            }
            .overlay { if !loaded && error == nil { ProgressView() } }
            .task(id: session.token) { await load() }
            .onChange(of: aiSort) { Task { await load() } }
            .onChange(of: pro.isPro) { Task { await load() } }
            .sheet(isPresented: $pro.showingPlans) { ProPlansView() }
        }
    }

    private func row(_ m: Message) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(m.sender).font(.mb(.subheadline, .semibold)).foregroundStyle(m.isJunk ? Color.accentColor : .primary)
            Text(m.subject ?? "(no subject)").font(.mb(.subheadline))
            if let snippet = m.snippet, !snippet.isEmpty { Text(Summary.preview(snippet)).font(.mb(.footnote)).foregroundStyle(.secondary).lineLimit(3) }
            Text(caption(m))
                .font(.mb(.caption)).foregroundStyle(.secondary)
            if m.needsYou == true {
                HStack(spacing: 16) {
                    if let link = m.link { Link("Open in your mail", destination: link) }
                    if let reply = m.replyLink { Link("Write a reply", destination: reply) }
                }
                .font(.mb(.subheadline)).buttonStyle(.borderless) // so a tap opens one link, not both
            }
        }
        .padding(.vertical, 2)
        .swipeActions(edge: .trailing) {
            Button("Trash", role: .destructive) { Task { await run(.delete, m) } }
            Button("Archive") { Task { await run(.archive, m) } }.tint(.gray)
            if let folder = m.folder { Button("File") { Task { await run(.organize, m) } }.tint(.accentColor).accessibilityLabel("File to \(folder)") }
        }
        .swipeActions(edge: .leading) {
            if ["Junk", "Promotions", "Newsletters"].contains(m.category ?? "") && (m.listUnsubscribe ?? "").isEmpty == false {
                Button("Unsubscribe") { Task { await run(.unsubscribe, m) } }.tint(.accentColor)
            }
        }
        .contextMenu {
            if ["Junk", "Promotions", "Newsletters"].contains(m.category ?? "") && (m.listUnsubscribe ?? "").isEmpty == false {
                Button("Unsubscribe") { Task { await run(.unsubscribe, m) } }
            }
            if let folder = m.folder { Button("File to \(folder)") { Task { await run(.organize, m) } } }
            Button("Archive") { Task { await run(.archive, m) } }
            Menu("Sender rule") {
                SenderRulePicker(from: m.from) {
                    messages = SenderRules.apply(messages)
                    Task { await load() }
                }
            }.disabled(filing)
            Button("Trash", role: .destructive) { Task { await run(.delete, m) } }
        }
    }

    private func caption(_ m: Message) -> String {
        if m.needsYou == true { return "Stays until you archive it" }
        if m.kept == true { return "Your rule, stays put" }
        if m.isJunk, m.folder == "Junk" { return "\(m.score) signals: \(m.reasons.joined(separator: ", "))" }
        return m.folder.map { "Goes to \($0)" } ?? "A person, stays put"
    }

    private func load() async {
        guard let api = session.api else { return }
        do {
            messages = try await api.messages(); error = nil
        } catch {
            self.error = error.localizedDescription
            if error.localizedDescription.hasPrefix("Session expired") { session.signOut() }
        }
        loaded = true
    }

    private func fileAll() async {
        guard let api = session.api else { return }
        filing = true; defer { filing = false }
        do {
            let result = try await api.organize(filable)
            let filedFolders = Set(result.organized.keys)
            withAnimation { messages.removeAll { $0.folder.map(filedFolders.contains) ?? false } }
            note = "Filed \(result.total) into \(filedFolders.count) boxes\(result.failed > 0 ? ", \(result.failed) failed" : ""). Nothing was deleted."
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    /// Inbox zero: file what has a box, archive the people, leave what needs the user. Nothing is deleted.
    private func clearAll() async {
        await fileAll()
        if let api = session.api, !people.isEmpty {
            do {
                let leaving = people
                // all or nothing, unless it is Outlook, so anything short of all of them stays on screen until the reload below
                if try await api.archive(leaving) == leaving.count { withAnimation { messages.removeAll { m in leaving.contains { $0.id == m.id } } } }
            } catch { self.error = error.localizedDescription }
        }
        // The server hands over 30 at a time, so show what is still there. The demo is fixed sample mail and would all come back.
        if error == nil, !session.isDemo { await load() }
        let left = needing.isEmpty ? "" : " \(needing.count) left for you to deal with, then archive."
        let more = filable.count + people.count
        if error == nil, more > 0 {
            note = "\(more) more to clear. Look them over, then press Clear inbox again.\(left) Nothing was deleted."
        } else if error == nil { note = "Inbox cleared. Machine mail is in its box, people are in your archive.\(left) Nothing was deleted." }
    }

    private func run(_ action: Action, _ m: Message) async {
        guard let api = session.api else { return }
        do {
            try await api.perform(action, on: m)
            withAnimation { messages.removeAll { $0.id == m.id } }
        } catch { self.error = error.localizedDescription }
    }
}

/// The choices for one sender's rule, to put inside a menu. `changed` runs after a new choice is saved.
struct SenderRulePicker: View {
    let from: String
    let changed: () -> Void

    var body: some View {
        Picker("Sender rule", selection: Binding(
            get: { SenderRules.all[senderAddress(from)] },
            set: { SenderRules.set($0, for: from); changed() }
        )) {
            Text("No rule").tag(String?.none)
            Text("Always keep sender").tag(String?.some(SenderRules.keep))
            ForEach(allFolders, id: \.self) { Text("Always file to \($0)").tag(String?.some($0)) }
        }
        .pickerStyle(.inline).labelsHidden()
    }
}

/// Old Gmail labels or iCloud folders that mean the same as one of ours. Each moves only when its own Merge button is pressed. Nothing is deleted.
struct MergeSection: View {
    let api: API
    @State private var labels: [MergeLabel] = []
    @State private var merging: String?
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
                            Button(merging == label.id ? "Merging..." : "Merge") { Task { await merge(label) } }
                                .buttonStyle(.borderless).disabled(merging != nil)
                        }
                    }
                } header: {
                    Text("Merge your old folders")
                } footer: {
                    Text(line.isEmpty ? "Every message in the old folder moves, including mail from people. No mail is deleted. Gmail hides the empty label. iCloud keeps the empty folder." : line)
                }
            }
        }
        .task(id: api.token) { await reload() }
    }

    private func reload() async {
        labels = (try? await api.mergeLabels()) ?? []
    }

    private func merge(_ label: MergeLabel) async {
        merging = label.id; defer { merging = nil }
        var moved = 0, failed = false, more = true
        do {
            // a very big label takes more than one round
            for _ in 0..<20 {
                let result = try await api.merge(labelId: label.id)
                moved += result.moved
                failed = result.failed > 0
                more = result.more
                if failed || !more { break }
            }
            line = failed ? "\(moved) moved, some could not. Try again." : "\(moved) moved into \(label.folder). Nothing was deleted."
        } catch {
            line = error.localizedDescription
        }
        await reload()
    }
}
