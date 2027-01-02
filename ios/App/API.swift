import Foundation

// The API stays on the host the Google callback is registered on, whatever the app is called this week.
let apiBase = URL(string: "https://hagaki.jaybulb.com")!

/// Smart sorting sends sender, subject and a short preview to a language model on the server. Part of Mailbag Pro, and on unless the user turns it off.
var aiSortEnabled: Bool { ProStore.lastKnown && (UserDefaults.standard.object(forKey: "aiSort") as? Bool ?? true) }

struct Message: Codable, Identifiable, Equatable {
    let id: String
    let from: String
    let subject: String?
    let snippet: String?
    let score: Int
    let reasons: [String]
    let isJunk: Bool
    var category: String?
    let listUnsubscribe: String?
    let oneClick: Bool?
    /// Debt, legal or government mail: Clear inbox leaves it until the user archives it.
    var needsYou: Bool? = nil
    var replied: Bool? = nil
    /// Still on the to-do list: not answered yet, or mail that stays until the user archives it.
    var isToDo: Bool { needsYou == true || kept == true || replied != true }
    /// Where to read and answer that mail in the user's own webmail. Nil for mail read from Mail.app.
    var openUrl: String? = nil
    var link: URL? { openUrl.flatMap { URL(string: $0) } }
    /// A started reply to mail that needs the user, opened in their mail app. Nil when nobody reads the address.
    var replyUrl: String? = nil
    var replyLink: URL? { replyUrl.flatMap { URL(string: $0) } }
    /// The user's own rule keeps this sender in the inbox, so Clear inbox leaves it. Set by `SenderRules`, never by the server.
    var kept: Bool? = nil

    var sender: String {
        let name = from.split(separator: "<").first.map { $0.trimmingCharacters(in: .whitespaces.union(CharacterSet(charactersIn: "\""))) } ?? ""
        // "<a@b.example>" with no name in front: show the bare address
        return name.isEmpty || from.hasPrefix("<") ? senderAddress(from) : name
    }
    var domain: String { senderDomain(from) }
    /// One of the smart folders, or nil when the mail is from a person and stays in the inbox.
    var folder: String? { allFolders.contains(category ?? "") ? category : nil }
}

/// The smart folders, one per kind of machine mail.
let smartFolders = ["Receipts", "Money", "Travel", "School", "Dev", "AI", "Accounts", "Newsletters", "Social", "Promotions", "Junk"]

/// Every folder mail can be filed to. Customers and Suppliers only fill through the user's own sender rules,
/// so Sort old mail, which goes by `smartFolders`, never moves mail out of them.
let allFolders = smartFolders + ["Customers", "Suppliers"]

/// The user's own rules, one per address: always keep it in the inbox, or always file it to one folder. Saved on this device only.
enum SenderRules {
    static let keep = "Inbox"
    private static let key = "senderRules"

    static var all: [String: String] { UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:] }

    /// `rule` is `keep`, a folder, or nil for no rule.
    static func set(_ rule: String?, for from: String) {
        let address = senderAddress(from)
        guard !address.isEmpty else { return }
        var rules = all
        rules[address] = rule
        UserDefaults.standard.set(rules, forKey: key)
    }

    /// A folder rule never files mail that needs the user.
    static func apply(_ messages: [Message], rules: [String: String] = SenderRules.all) -> [Message] {
        messages.map { message in
            var m = message
            let rule = rules[senderAddress(m.from)]
            m.kept = rule == keep ? true : nil
            if rule == keep { m.category = keep } else if let rule, allFolders.contains(rule), m.needsYou != true { m.category = rule }
            return m
        }
    }
}

/// Mail the app read itself, sent to /api/sort with no body text.
struct MailItem: Codable { let id: String; let from: String; let subject: String; var folder: String? = nil; var replied: Bool? = nil }

enum Action: String { case archive, delete, unsubscribe, organize }

func senderDomain(_ from: String) -> String {
    guard let at = from.lastIndex(of: "@") else { return from.lowercased() }
    return String(from[from.index(after: at)...]).trimmingCharacters(in: CharacterSet(charactersIn: "> ")).lowercased()
}

/// The bare address in lowercase, without the name in front.
func senderAddress(_ from: String) -> String {
    var address = from[...]
    if let open = from.firstIndex(of: "<"), let close = from[open...].firstIndex(of: ">") { address = from[from.index(after: open)..<close] }
    return address.trimmingCharacters(in: .whitespaces).lowercased()
}

/// Junk senders who mailed more than once and offered an unsubscribe link, most frequent first.
func repeatSenders(_ messages: [Message]) -> [(domain: String, messages: [Message])] {
    let junk = messages.filter { ["Junk", "Promotions", "Newsletters"].contains($0.category ?? "") && ($0.listUnsubscribe ?? "").isEmpty == false }
    return Dictionary(grouping: junk, by: \.domain)
        .filter { $0.value.count > 1 }
        .map { (domain: $0.key, messages: $0.value) }
        .sorted { $0.messages.count > $1.messages.count }
}

struct OrganizeResult: Decodable, Equatable {
    let organized: [String: Int]
    let failed: Int
    var total: Int { organized.values.reduce(0, +) }
}

/// An old label or folder that can be merged into one of ours. `count` is how many messages it holds.
struct MergeLabel: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    let folder: String
    let count: Int
}

struct MergeResult: Decodable, Equatable {
    let moved: Int
    let failed: Int
    let more: Bool
}

struct APIError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

struct API {
    var token: String
    var session: URLSession = .shared

    func request(_ path: String, method: String = "GET", body: Data? = nil) -> URLRequest {
        var r = URLRequest(url: apiBase.appendingPathComponent(path))
        r.httpMethod = method
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body { r.httpBody = body; r.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        return r
    }

    func messages() async throws -> [Message] {
        var r = request("api/messages")
        // v=2: this app knows all eleven folders
        r.url = URL(string: r.url!.absoluteString + "?v=2" + (aiSortEnabled ? "" : "&ai=0"))
        let (data, response) = try await session.data(for: r)
        try check(response, data)
        return SenderRules.apply(try JSONDecoder().decode([Message].self, from: data))
    }

    func perform(_ action: Action, on m: Message) async throws {
        struct Body: Encodable { let messageId: String; let action: String; let category: String?; let listUnsubscribe: String?; let oneClick: Bool? }
        let body = try JSONEncoder().encode(Body(messageId: m.id, action: action.rawValue, category: m.folder, listUnsubscribe: m.listUnsubscribe, oneClick: m.oneClick))
        let (data, response) = try await session.data(for: request("api/action", method: "POST", body: body))
        try check(response, data)
    }

    /// What kind of session this is (gmail, icloud, outlook, mac, demo) and the address it belongs to.
    /// The address is empty for the demo and Mail.app sessions.
    func whoami() async throws -> (provider: String, email: String) {
        let (data, response) = try await session.data(for: request("api/whoami"))
        try check(response, data)
        struct Who: Decodable { let provider: String; let email: String }
        let who = try JSONDecoder().decode(Who.self, from: data)
        return (who.provider, who.email)
    }

    /// Drops the session on the server, so a signed-out account leaves no token behind. Best effort.
    func logout() async { _ = try? await session.data(for: request("auth/logout", method: "POST")) }

    /// Sorts mail the app read itself (Mail.app), same rules and AI pass as the server's own inboxes.
    func sort(_ items: [MailItem], resort: Bool = false) async throws -> [Message] {
        struct Body: Encodable { let items: [MailItem]; let ai: Bool; let v = 2 }
        let (data, response) = try await session.data(for: request(resort ? "api/resort" : "api/sort", method: "POST", body: try JSONEncoder().encode(Body(items: items, ai: aiSortEnabled))))
        try check(response, data)
        let sorted = try JSONDecoder().decode([Message].self, from: data)
        return resort ? sorted : SenderRules.apply(sorted)
    }

    /// Sorts Gmail that is already out of the inbox, page by page. Only labels change. Returns how many moved.
    /// Senders the user has a rule for are left where they are.
    func resortGmail() async throws -> Int {
        struct Body: Encodable { let pageToken: String?; let skip: [String] }
        let skip = Array(SenderRules.all.keys)
        struct Page: Decodable { let moved: Int; let next: String? }
        var moved = 0, next: String?
        // ponytail: newest 2,000 messages, raise the page count if someone needs more
        for _ in 0..<140 {
            let (data, response) = try await session.data(for: request("api/resort", method: "POST", body: try JSONEncoder().encode(Body(pageToken: next, skip: skip))))
            try check(response, data)
            let page = try JSONDecoder().decode(Page.self, from: data)
            moved += page.moved; next = page.next
            if next == nil { break }
        }
        return moved
    }

    /// Files every message that has a smart folder, in one pass. Nothing is deleted.
    func organize(_ messages: [Message]) async throws -> OrganizeResult {
        struct Item: Encodable { let messageId: String; let category: String }
        struct Body: Encodable { let items: [Item] }
        let items = messages.compactMap { m in m.folder.map { Item(messageId: m.id, category: $0) } }
        let body = try JSONEncoder().encode(Body(items: items))
        let (data, response) = try await session.data(for: request("api/organize", method: "POST", body: body))
        try check(response, data)
        return try JSONDecoder().decode(OrganizeResult.self, from: data)
    }

    /// Archives them all in one request: mail servers cut off an account that signs in thirty times in a row. Returns how many moved.
    func archive(_ messages: [Message]) async throws -> Int {
        guard !messages.isEmpty else { return 0 }
        struct Body: Encodable { let messageIds: [String] }
        struct Done: Decodable { let archived: Int }
        let body = try JSONEncoder().encode(Body(messageIds: messages.map(\.id)))
        let (data, response) = try await session.data(for: request("api/archive", method: "POST", body: body))
        try check(response, data)
        return try JSONDecoder().decode(Done.self, from: data).archived
    }

    /// The user's own Gmail labels or iCloud folders that match one of ours and still hold mail. Changes nothing.
    func mergeLabels() async throws -> [MergeLabel] {
        let (data, response) = try await session.data(for: request("api/merge"))
        try check(response, data)
        return try JSONDecoder().decode([MergeLabel].self, from: data)
    }

    /// Moves everything under one of those labels or folders into ours. Nothing is deleted.
    func merge(labelId: String) async throws -> MergeResult {
        struct Body: Encodable { let labelId: String }
        let (data, response) = try await session.data(for: request("api/merge", method: "POST", body: try JSONEncoder().encode(Body(labelId: labelId))))
        try check(response, data)
        return try JSONDecoder().decode(MergeResult.self, from: data)
    }

    private func check(_ response: URLResponse, _ data: Data) throws {
        guard let http = response as? HTTPURLResponse else { throw APIError(message: "No response") }
        if http.statusCode == 401 { throw APIError(message: "Session expired. Sign in again.") }
        if http.statusCode >= 400 { throw APIError(message: String(data: data, encoding: .utf8) ?? "Request failed") }
    }
}

enum Auth {
    static func demo() async throws -> String { try await token("auth/demo", body: nil) }
    static func mac() async throws -> String { try await token("auth/mac", body: nil) }

    /// iCloud, or Gmail with a Google app password: both are plain IMAP on the server.
    static func icloud(email: String, appPassword: String, gmail: Bool = false) async throws -> String {
        try await token("auth/icloud", body: ["email": email, "appPassword": appPassword, "provider": gmail ? "gmail" : "icloud"])
    }

    /// Any other mail that takes an address and a password. The server finds where it lives, unless `server` says so.
    static func imap(email: String, appPassword: String, server: String) async throws -> String {
        try await token("auth/imap", body: ["email": email, "appPassword": appPassword, "server": server])
    }

    private static func token(_ path: String, body: [String: String]?) async throws -> String {
        var r = URLRequest(url: apiBase.appendingPathComponent(path))
        r.httpMethod = "POST"
        if let body { r.httpBody = try JSONEncoder().encode(body); r.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (data, response) = try await URLSession.shared.data(for: r)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw APIError(message: String(data: data, encoding: .utf8) ?? "Sign in failed")
        }
        struct T: Decodable { let token: String }
        return try JSONDecoder().decode(T.self, from: data).token
    }
}
