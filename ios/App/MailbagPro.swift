import SwiftUI

extension ProPlan {
    static let app = ProPlan(
        name: "Mailbag Pro", base: "com.nulljosh.sieve.pro", firstVersion: "1.1.0", firstBuild: "202612181500",
        symbol: "tray.full.fill",
        points: [("Smart sorting reads what the rules can't place and picks its folder", "wand.and.stars")],
        alwaysFree: "Clear inbox, the folders, unsubscribing and as many mailboxes as you like stay free.",
        privacy: URL(string: "https://mailbag.jaybulb.com/privacy")!)
}

extension Binding where Value == Bool {
    /// A switch for a Pro feature: off without Pro, and turning it on opens the plans.
    @MainActor var needingPro: Binding<Bool> {
        Binding { ProStore.shared.isPro && wrappedValue } set: { on in
            if on, !ProStore.shared.isPro { ProStore.shared.showingPlans = true } else { wrappedValue = on }
        }
    }
}
