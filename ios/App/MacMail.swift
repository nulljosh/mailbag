#if os(macOS)
import Foundation

/// Mail.app on this Mac, driven over Apple Events. Mac only: needs the Apple Events entitlement for Mail.
/// Mail stays on the Mac; only sender and subject go to /api/sort.
/// Gmail accounts are skipped: Mail.app's move only copies into a Gmail label and the mail stays in the inbox,
/// so Gmail is cleared through the Gmail connection instead.
enum MacMail {
    private static let sep = "\u{1F}", rowSep = "\u{1E}"

    private static func run(_ source: String) throws -> String {
        var err: NSDictionary?
        let out = NSAppleScript(source: source)?.executeAndReturnError(&err)
        if let err { throw APIError(message: "Mail: \(err[NSAppleScript.errorMessage] ?? err)") }
        return out?.stringValue ?? ""
    }

    private static func quoted(_ s: String) -> String {
        "\"" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
    }

    struct Account: Identifiable { let name: String; let email: String; let count: Int; let isGmail: Bool; var id: String { name } }

    /// Every account Mail.app knows, with its inbox size. Gmail ones are listed but cannot be cleared from here.
    static func accounts() throws -> [Account] {
        let out = try run("""
        set us to (ASCII character 31)
        set rs to (ASCII character 30)
        set out to ""
        tell application "Mail"
            repeat with a in every account
                set n to 0
                try
                    set n to count of messages of mailbox "INBOX" of a
                end try
                set out to out & (name of a) & us & (server name of a) & us & n & us & (user name of a) & rs
            end repeat
        end tell
        return out
        """)
        return out.components(separatedBy: rowSep).compactMap { row in
            let f = row.components(separatedBy: sep)
            return f.count == 4 ? Account(name: f[0], email: f[3], count: Int(f[2]) ?? 0, isGmail: f[1].lowercased().contains("gmail")) : nil
        }
    }

    /// Every inbox message in every non-Gmail account. The id is "account<US>message id".
    static func inbox() throws -> [MailItem] {
        let out = try run("""
        set us to (ASCII character 31)
        set rs to (ASCII character 30)
        set out to ""
        tell application "Mail"
            repeat with a in every account
                if (server name of a) does not contain "gmail" then
                    try
                        repeat with m in (every message of mailbox "INBOX" of a)
                            set out to out & (name of a) & us & (id of m) & us & (sender of m) & us & (subject of m) & us & (was replied to of m) & rs
                        end repeat
                    end try
                end if
            end repeat
        end tell
        return out
        """)
        return out.components(separatedBy: rowSep).compactMap { row in
            let f = row.components(separatedBy: sep)
            return f.count == 5 ? MailItem(id: f[0] + sep + f[1], from: f[2], subject: f[3], replied: f[4] == "true") : nil
        }
    }

    /// Opens one inbox message in Mail, so it can be read and answered. Takes an id from `inbox()`.
    static func open(_ id: String) throws {
        let f = id.components(separatedBy: sep)
        guard f.count == 2, let mid = Int(f[1]) else { return }
        _ = try run("""
        tell application "Mail"
            open (first message of mailbox "INBOX" of account \(quoted(f[0])) whose id is \(mid))
            activate
        end tell
        """)
    }

    /// The start of one inbox message as plain text. It stays on this Mac. Takes an id from `inbox()`.
    static func body(_ id: String) throws -> String {
        let f = id.components(separatedBy: sep)
        guard f.count == 2, let mid = Int(f[1]) else { return "" }
        return try run("""
        tell application "Mail" to set t to content of (first message of mailbox "INBOX" of account \(quoted(f[0])) whose id is \(mid))
        if (length of t) > 3000 then set t to text 1 thru 3000 of t
        return t
        """)
    }

    /// Moves one inbox message to its account's Trash. True only if it really left the inbox.
    static func trash(_ id: String) throws -> Bool {
        let f = id.components(separatedBy: sep)
        guard f.count == 2, let mid = Int(f[1]) else { return false }
        return try run("""
        tell application "Mail"
            set b to mailbox "INBOX" of account \(quoted(f[0]))
            try
                delete (first message of b whose id is \(mid))
            end try
            return ((count of (messages of b whose id is \(mid))) is 0) as string
        end tell
        """) == "true"
    }

    /// Mail that was already cleared: what sits in Mailbag's folders and the newest 500 in Archive, per non-Gmail account.
    /// The id is "account<US>message id<US>mailbox".
    static func cleared() throws -> [MailItem] {
        let names = (smartFolders + ["Archive"]).map(quoted).joined(separator: ", ")
        let out = try run("""
        set us to (ASCII character 31)
        set rs to (ASCII character 30)
        set out to ""
        tell application "Mail"
            repeat with a in every account
                if (server name of a) does not contain "gmail" then
                    repeat with f in {\(names)}
                        try
                            set f to f as string
                            if f is "Archive" then
                                set b to mailbox "Archive" of a
                            else
                                set b to mailbox f of mailbox "Mailbag" of a
                            end if
                            set n to count of messages of b
                            if n > 500 then set n to 500
                            if n > 0 then
                                set ms to messages 1 thru n of b
                                repeat with m in ms
                                    set out to out & (name of a) & us & (id of m) & us & f & us & (sender of m) & us & (subject of m) & rs
                                end repeat
                            end if
                        end try
                    end repeat
                end if
            end repeat
        end tell
        return out
        """)
        return out.components(separatedBy: rowSep).compactMap { row in
            let f = row.components(separatedBy: sep)
            return f.count == 5 ? MailItem(id: f[0...2].joined(separator: sep), from: f[3], subject: f[4], folder: f[2] == "Archive" ? nil : f[2]) : nil
        }
    }

    /// Folders that use the user's own mailbox of that name when there is one.
    private static let ownFolders = ["Money", "School", "AI", "Accounts"]

    /// Where one kind of mail can sit in account `a`, as AppleScript.
    static func boxes(_ folder: String) -> [String] {
        let inMailbag = "mailbox \(quoted(folder)) of mailbox \"Mailbag\" of a"
        return ownFolders.contains(folder) ? ["mailbox \(quoted(folder)) of a", inMailbag] : [inMailbag]
    }

    /// A smart mailbox: one kind of filed mail from every account in Mail, newest first, up to 100 from each place.
    /// Mail's own smart mailboxes are not open to scripts, so the app gathers the mail itself. Gmail is fine here: it is only read.
    static func filed(in folder: String) throws -> [MailItem] {
        let reads = boxes(folder).map { """
        try
            set b to \($0)
            set n to count of messages of b
            if n > 100 then set n to 100
            if n > 0 then
                set ms to messages 1 thru n of b
                repeat with m in ms
                    set out to out & (name of a) & us & (id of m) & us & ((date received of m) - t0) & us & (sender of m) & us & (subject of m) & rs
                end repeat
            end if
        end try
        """ }.joined(separator: "\n")
        return filedItems(try run("""
        set us to (ASCII character 31)
        set rs to (ASCII character 30)
        set out to ""
        set t0 to current date
        tell application "Mail"
            repeat with a in every account
                \(reads)
            end repeat
        end tell
        return out
        """), folder: folder)
    }

    /// Reads the rows `filed` gets back: account, message id, seconds from now (negative), sender, subject.
    static func filedItems(_ out: String, folder: String) -> [MailItem] {
        out.components(separatedBy: rowSep).compactMap { row -> (when: Double, item: MailItem)? in
            let f = row.components(separatedBy: sep)
            guard f.count == 5 else { return nil }
            return (when: Double(f[2]) ?? -Double.infinity, item: MailItem(id: f[0] + sep + f[1], from: f[3], subject: f[4], folder: folder))
        }
        .sorted { $0.when > $1.when }.map(\.item)
    }

    /// Opens one message from `filed` in Mail.
    static func open(_ item: MailItem) throws {
        let f = item.id.components(separatedBy: sep)
        guard f.count == 2, let mid = Int(f[1]), let folder = item.folder else { return }
        let tries = boxes(folder).map { """
        if not opened then
            try
                open (first message of \($0) whose id is \(mid))
                set opened to true
            end try
        end if
        """ }.joined(separator: "\n")
        let out = try run("set opened to false\ntell application \"Mail\"\nset a to account \(quoted(f[0]))\n\(tries)\nif opened then activate\nend tell\nreturn opened as string")
        if out != "true" { throw APIError(message: "Could not open that one in Mail.") }
    }

    /// Files each message into Mailbag/<folder> in its own account; mail from people goes to Archive. Nothing is deleted.
    /// Returns how many of each kind really moved, counted by Mail itself, since any single move can fail.
    static func clear(_ messages: [Message]) throws -> (filed: Int, archived: Int) {
        var lines: [String] = []
        for m in messages {
            let f = m.id.components(separatedBy: sep)
            guard f.count >= 2, let mid = Int(f[1]) else { continue }
            let acct = "account \(quoted(f[0]))"
            let box = f.count == 3 ? f[2] : "INBOX"
            let src = ["INBOX", "Archive"].contains(box) ? "mailbox \(quoted(box)) of \(acct)" : "mailbox \(quoted(box)) of mailbox \"Mailbag\" of \(acct)"
            // The newer folders use the user's own mailbox of that name if there is one, so nobody ends up with two Schools.
            let own = m.folder.map { ownFolders.contains($0) } ?? false
            let inMailbag = m.folder.map { """
            if not (exists mailbox "Mailbag/\($0)" of \(acct)) then make new mailbox with properties {name:"Mailbag/\($0)"} at \(acct)
            set dest to mailbox \(quoted($0)) of mailbox "Mailbag" of \(acct)
            """ } ?? "set dest to mailbox \"Archive\" of \(acct)"
            let pick = own ? "if exists mailbox \(quoted(m.folder!)) of \(acct) then\nset dest to mailbox \(quoted(m.folder!)) of \(acct)\nelse\n\(inMailbag)\nend if" : inMailbag
            let counter = m.folder == nil ? "nArchived" : "nFiled"
            lines.append("""
            set moved to false
            try
                \(pick)
                move (first message of \(src) whose id is \(mid)) to dest
                set moved to true
            on error
                -- Mail can report an error for a move that worked, so look
                try
                    set moved to ((count of (messages of \(src) whose id is \(mid))) is 0)
                end try
            end try
            if moved then set \(counter) to \(counter) + 1
            """)
        }
        let out = try run("set nFiled to 0\nset nArchived to 0\ntell application \"Mail\"\n\(lines.joined(separator: "\n"))\nend tell\nreturn (nFiled as string) & \",\" & (nArchived as string)")
        let n = out.split(separator: ",").map { Int($0) ?? 0 }
        return (n.first ?? 0, n.count > 1 ? n[1] : 0)
    }

    /// Mailbox names that mean one of ours, the same names the server's SAME_AS takes. Junk is only "junk mail" or "spam":
    /// a mailbox named just "Junk" is the provider's own, so it is never offered.
    private static let sameAs: [(folder: String, names: Set<String>)] = [
        ("Receipts", ["receipt", "receipts", "invoice", "invoices", "bill", "bills", "purchase", "purchases"]),
        ("Travel", ["travel", "trip", "trips", "flight", "flights", "hotel", "hotels"]),
        ("Dev", ["dev", "developer", "github", "gitlab"]),
        ("Newsletters", ["newsletter", "newsletters", "mailing list", "mailing lists", "digest", "digests"]),
        ("Social", ["social", "social media", "social network", "social networks"]),
        ("Promotions", ["promotion", "promotions", "promo", "promos", "deals", "deal", "coupon", "coupons"]),
        ("Junk", ["junk mail", "spam"]),
    ]

    /// The folder a mailbox name means, or nil.
    static func sameFolder(_ name: String) -> String? {
        let n = name.trimmingCharacters(in: .whitespaces).lowercased()
        return sameAs.first { $0.names.contains(n) }?.folder
    }

    /// Old top-level mailboxes in every non-Gmail account that mean one of ours and still hold mail. Changes nothing.
    /// A mailbox with mailboxes under it is left alone. The id is "account<US>mailbox name".
    static func mergeList() throws -> [MergeLabel] {
        mergeItems(try run("""
        set us to (ASCII character 31)
        set rs to (ASCII character 30)
        set out to ""
        tell application "Mail"
            repeat with a in every account
                if (server name of a) does not contain "gmail" then
                    repeat with b in every mailbox of a
                        if (count of mailboxes of b) is 0 then
                            set out to out & (name of a) & us & (name of b) & us & (count of messages of b) & rs
                        end if
                    end repeat
                end if
            end repeat
        end tell
        return out
        """))
    }

    /// Reads the rows `mergeList` gets back: account, mailbox name, message count.
    static func mergeItems(_ out: String) -> [MergeLabel] {
        out.components(separatedBy: rowSep).compactMap { row in
            let f = row.components(separatedBy: sep)
            guard f.count == 3, let folder = sameFolder(f[1]), let n = Int(f[2]), n > 0 else { return nil }
            return MergeLabel(id: f[0] + sep + f[1], name: f[1], folder: folder, count: n)
        }
    }

    /// Moves every message in one old mailbox into Mailbag/<folder> in its own account. Nothing is deleted; the old mailbox stays, empty.
    /// Returns how many moved, counted by Mail itself. Takes an item from `mergeList()`.
    static func merge(_ label: MergeLabel) throws -> Int {
        let f = label.id.components(separatedBy: sep)
        guard f.count == 2 else { return 0 }
        let acct = "account \(quoted(f[0]))"
        let src = "mailbox \(quoted(f[1])) of \(acct)"
        let out = try run("""
        set nMoved to 0
        tell application "Mail"
            if exists \(src) then
                set nBefore to count of messages of \(src)
                if not (exists mailbox "Mailbag/\(label.folder)" of \(acct)) then make new mailbox with properties {name:"Mailbag/\(label.folder)"} at \(acct)
                set dest to mailbox \(quoted(label.folder)) of mailbox "Mailbag" of \(acct)
                repeat nBefore times
                    try
                        move message 1 of \(src) to dest
                    end try
                end repeat
                set nMoved to nBefore - (count of messages of \(src))
            end if
        end tell
        return nMoved as string
        """)
        return Int(out) ?? 0
    }
}

extension Session {
    /// Runs today's rules over mail that was cleared before. Nothing is deleted and the inbox is not touched.
    func sortOldMail() async throws -> Int {
        guard let api, !isDemo else { return 0 }
        guard isMacMail else { return try await api.resortGmail() }
        var moved = 0
        // mail from a sender the user has a rule for stays where it is
        let rules = SenderRules.all
        let items = try MacMail.cleared().filter { rules[senderAddress($0.from)] == nil }
        for start in stride(from: 0, to: items.count, by: 200) {
            let sorted = try await api.sort(Array(items[start..<min(start + 200, items.count)]), resort: true).filter { $0.category != nil }
            if !sorted.isEmpty { let n = try MacMail.clear(sorted); moved += n.filed + n.archived }
        }
        for token in gmailTokens.values { moved += try await API(token: token).resortGmail() }
        return moved
    }
}
#endif
