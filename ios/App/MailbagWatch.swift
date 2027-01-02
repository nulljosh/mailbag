#if os(iOS)
extension WatchLink {
    /// The watch lists what is still to do in the inbox.
    func send(inbox messages: [Message]) {
        let todo = messages.filter(\.isToDo)
        send(summary: todo.isEmpty ? "Inbox is clean" : "\(todo.count) to do",
             rows: todo.map { ["title": $0.sender, "detail": $0.subject ?? "(no subject)", "body": Summary.preview($0.snippet ?? "")] })
    }
}
#endif
