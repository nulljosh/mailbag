#if os(macOS)
import SwiftUI

/// Smart mailboxes: one kind of filed mail at a time, from every account in Mail. Only reads; a click opens the message in Mail.
struct SmartMailboxView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var folder = smartFolders[0]
    /// Nil while Mail is being read.
    @State private var items: [MailItem]?
    @State private var line = ""

    var body: some View {
        VStack(spacing: 16) {
            HStack {
                Picker("Smart mailbox", selection: $folder) { ForEach(smartFolders, id: \.self) { Text($0) } }
                    .accessibilityIdentifier("smart-mailbox")
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            if let items {
                if items.isEmpty {
                    Text(line.isEmpty ? "No mail here yet." : line).foregroundStyle(.secondary).frame(maxHeight: .infinity)
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 10) { ForEach(items, id: \.id) { row($0) } }
                    }
                    if !line.isEmpty { Text(line).font(.mb(.callout)).foregroundStyle(.secondary) }
                }
            } else {
                ProgressView().frame(maxHeight: .infinity)
            }
        }
        .padding(20)
        .frame(width: 400, height: 520)
        .background(paper)
        .task(id: folder) {
            items = nil; line = ""
            // let the spinner show first: reading Mail holds the main thread
            try? await Task.sleep(for: .milliseconds(50))
            if Task.isCancelled { return }
            do { items = try MacMail.filed(in: folder) } catch { line = error.localizedDescription; items = [] }
        }
    }

    private func row(_ item: MailItem) -> some View {
        Button {
            do { try MacMail.open(item); line = "" } catch { line = error.localizedDescription }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(item.from).font(.mb(.body, .semibold)).lineLimit(1)
                Text(item.subject.isEmpty ? "(no subject)" : item.subject).foregroundStyle(.secondary).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain).help("Open in Mail")
    }
}
#endif
