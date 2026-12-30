import Testing
import Foundation
@testable import Mailbag

private func msg(_ from: String, junk: Bool = true, unsub: String? = "<https://x.example/u>") -> Message {
    Message(id: UUID().uuidString, from: from, subject: "s", snippet: nil, score: junk ? 3 : 0, reasons: [], isJunk: junk, category: junk ? "Junk" : nil, listUnsubscribe: unsub, oneClick: nil)
}

@Test func domainAndSenderName() {
    #expect(senderDomain("DealDrop <hello@DealDrop.example>") == "dealdrop.example")
    #expect(msg("\"PayPal\" <a@b.example>").sender == "PayPal")
    #expect(msg("plain@x.example").sender == "plain@x.example")
    #expect(msg("<bare@x.example>").sender == "bare@x.example")
}

@Test func repeatSendersNeedTwoJunkMailsWithUnsubscribe() {
    let inbox = [msg("A <a@deal.example>"), msg("A <b@deal.example>"), msg("B <c@one.example>"),
                 msg("C <d@legit.example>", junk: false), msg("C <e@legit.example>", junk: false),
                 msg("D <f@nolink.example>", unsub: nil), msg("D <g@nolink.example>", unsub: nil)]
    let groups = repeatSenders(inbox)
    #expect(groups.map(\.domain) == ["deal.example"])
    #expect(groups[0].messages.count == 2)
}

@Test func previewDropsLinksAndLayout() {
    #expect(Summary.preview("Hi\u{200B}\n\n  there https://x.example/abc?d=1  friend\u{00A0}") == "Hi there friend")
    #expect(Summary.preview(String(repeating: "a", count: 300)).count == 223)
    #expect(Summary.preview("") == "")
}

@Test func requestsCarryTheBearerToken() {
    let r = API(token: "tok").request("api/messages")
    #expect(r.url?.host == apiBase.host)
    #expect(r.value(forHTTPHeaderField: "Authorization") == "Bearer tok")
}

@Test func messageDecodesWorkerJSON() throws {
    let json = #"[{"id":"d1","from":"Apple <a@x.example>","subject":"Act now","snippet":"s","score":3,"reasons":["urgency language"],"isJunk":true,"listUnsubscribe":"","oneClick":false}]"#
    let list = try JSONDecoder().decode([Message].self, from: Data(json.utf8))
    #expect(list.first?.isJunk == true)
}

@Test func keychainRoundTrip() {
    Keychain.set("test-key", "abc")
    #expect(Keychain.get("test-key") == "abc")
    Keychain.set("test-key", nil)
    #expect(Keychain.get("test-key") == nil)
}

@Test func smartFolderIsNilForPeople() throws {
    let json = #"[{"id":"1","from":"Stripe <r@stripe.com>","subject":"Receipt","snippet":"s","score":0,"reasons":[],"isJunk":false,"category":"Receipts","listUnsubscribe":"","oneClick":false},{"id":"2","from":"Sam <sam@x.org>","subject":"Lunch","snippet":"s","score":0,"reasons":[],"isJunk":false,"category":"Inbox","listUnsubscribe":"","oneClick":false}]"#
    let list = try JSONDecoder().decode([Message].self, from: Data(json.utf8))
    #expect(list[0].folder == "Receipts")
    #expect(list[1].folder == nil)
    #expect(smartFolders.count == 11)
}

@Test func senderRulesKeepOrFileButNeverMoveMailThatNeedsYou() {
    #expect(senderAddress("Pat <Pat@Shop.example>") == "pat@shop.example")
    #expect(senderAddress(" plain@x.example ") == "plain@x.example")
    var debt = msg("Pat <pat@shop.example>", junk: false)
    debt.needsYou = true
    let rules = ["pat@shop.example": "Customers", "deals@shop.example": SenderRules.keep]
    let out = SenderRules.apply([msg("Pat <Pat@shop.example>", junk: false), msg("Deals <deals@shop.example>"), debt, msg("Bad <b@bad.example>")], rules: rules)
    #expect(out.map(\.folder) == ["Customers", nil, nil, "Junk"])
    #expect(out.map { $0.kept == true } == [false, true, false, false])
}

@Test func organizeResultCountsEveryBox() throws {
    let r = try JSONDecoder().decode(OrganizeResult.self, from: Data(#"{"organized":{"Dev":2,"Travel":1},"failed":0}"#.utf8))
    #expect(r.total == 3)
}

/// Live end to end, no UI automation needed: the app's own demo sign-in, inbox and File everything
/// against the live API. Runs inside the app on Mac and iPhone.
@Test func demoInboxFilesEverythingLive() async throws {
    let api = API(token: try await Auth.demo())
    let inbox = try await api.messages()
    #expect(inbox.count >= 8)
    #expect(Set(inbox.compactMap(\.folder)).isSuperset(of: ["Receipts", "Travel", "Dev", "Newsletters", "Social", "Junk"]))
    #expect(inbox.filter { $0.folder == nil }.map(\.sender) == ["Sam Rivera"])
    let result = try await api.organize(inbox)
    #expect(result.failed == 0)
    #expect(result.total == inbox.filter { $0.folder != nil }.count)
}

#if os(macOS)
@Test func offersTheGmailAccountThatHasMailFirst() {
    #expect(gmailToOffer([]) == nil)
    #expect(gmailToOffer([("a@gmail.example", 0), ("b@gmail.example", 3)]) == "b@gmail.example")
    #expect(gmailToOffer([("a@gmail.example", 0), ("b@gmail.example", 0)]) == "a@gmail.example")
}

@Test func smartMailboxGathersAccountsNewestFirst() {
    let out = "iCloud\u{1F}7\u{1F}-900\u{1F}Old <o@x.example>\u{1F}First\u{1E}Work\u{1F}9\u{1F}-60\u{1F}New <n@x.example>\u{1F}Second\u{1E}"
    let items = MacMail.filedItems(out, folder: "Receipts")
    #expect(items.map(\.subject) == ["Second", "First"])
    #expect(items.map(\.id) == ["Work\u{1F}9", "iCloud\u{1F}7"])
    #expect(MacMail.filedItems("", folder: "Receipts").isEmpty)
}

@Test func smartMailboxLooksInTheUsersOwnFolderToo() {
    #expect(MacMail.boxes("Dev") == ["mailbox \"Dev\" of mailbox \"Mailbag\" of a"])
    #expect(MacMail.boxes("School") == ["mailbox \"School\" of a", "mailbox \"School\" of mailbox \"Mailbag\" of a"])
}

@Test func oldMailboxesMergeOnlyWhenTheyMeanOurs() {
    #expect(MacMail.sameFolder("Receipts") == "Receipts")
    #expect(MacMail.sameFolder(" Github ") == "Dev")
    #expect(MacMail.sameFolder("Spam") == "Junk")
    #expect(MacMail.sameFolder("Junk") == nil)
    #expect(MacMail.sameFolder("Clients") == nil)
    let items = MacMail.mergeItems("Work\u{1F}Receipts\u{1F}4\u{1E}Work\u{1F}Clients\u{1F}9\u{1E}Work\u{1F}Travel\u{1F}0\u{1E}")
    #expect(items.map(\.id) == ["Work\u{1F}Receipts"])
    #expect(items.map(\.folder) == ["Receipts"])
    #expect(items.map(\.count) == [4])
}
#endif
