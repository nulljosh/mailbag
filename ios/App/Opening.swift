import SwiftUI

#if os(macOS)
private let openingBackground = paper
#else
/// The same colour as the system launch screen, so there is no flash.
private let openingBackground = Color(uiColor: .systemBackground)
#endif

/// The mail bag from `brand/mark.svg`, drawn on the same 1024 grid. Keep the two matching.
struct BagMark: Shape {
    func path(in rect: CGRect) -> Path {
        let bar = CGPath(roundedRect: CGRect(x: 280, y: 452, width: 464, height: 66), cornerWidth: 33, cornerHeight: 33, transform: nil)
        let gap = bar.union(bar.copy(strokingWithWidth: 28, lineCap: .round, lineJoin: .round, miterLimit: 10))
        var tilt = CGAffineTransform(translationX: 512, y: 352).rotated(by: -8 * .pi / 180)
        let letter = CGPath(roundedRect: CGRect(x: -200, y: -142, width: 400, height: 284), cornerWidth: 36, cornerHeight: 36, transform: &tilt)
        let flap = CGMutablePath()
        flap.addLines(between: [CGPoint(x: -168, y: -110), CGPoint(x: 0, y: 6), CGPoint(x: 168, y: -110)], transform: tilt)
        let bag = CGMutablePath()
        bag.move(to: CGPoint(x: 312, y: 534))
        bag.addLine(to: CGPoint(x: 712, y: 534))
        bag.addCurve(to: CGPoint(x: 746, y: 806), control1: CGPoint(x: 786, y: 600), control2: CGPoint(x: 806, y: 736))
        bag.addQuadCurve(to: CGPoint(x: 640, y: 848), control: CGPoint(x: 710, y: 848))
        bag.addLine(to: CGPoint(x: 384, y: 848))
        bag.addQuadCurve(to: CGPoint(x: 278, y: 806), control: CGPoint(x: 314, y: 848))
        bag.addCurve(to: CGPoint(x: 312, y: 534), control1: CGPoint(x: 218, y: 736), control2: CGPoint(x: 238, y: 600))
        bag.closeSubpath()

        let whole = CGMutablePath()
        whole.addPath(letter.subtracting(gap).subtracting(flap.copy(strokingWithWidth: 34, lineCap: .round, lineJoin: .round, miterLimit: 10)))
        whole.addPath(bar)
        whole.addPath(bag)
        let scale = min(rect.width, rect.height) / 1024
        return Path(whole).applying(CGAffineTransform(translationX: rect.midX - 512 * scale, y: rect.midY - 512 * scale).scaledBy(x: scale, y: scale))
    }
}

/// The bag draws itself in about a second, then grows and fades. The first screen is already loading behind it.
struct Splash: View {
    @Binding var shown: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var trim: CGFloat = 0
    @State private var fill = 0.0
    @State private var out = false

    var body: some View {
        ZStack {
            openingBackground.ignoresSafeArea()
            ZStack {
                BagMark().fill(brandBlue).opacity(fill)
                BagMark().trim(from: 0, to: trim).stroke(brandBlue, style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
            }
            .frame(width: 200, height: 200)
            .scaleEffect(out && !reduceMotion ? 3 : 1)
        }
        .opacity(out ? 0 : 1)
        .accessibilityHidden(true)
        .task {
            if reduceMotion { trim = 1; fill = 1 } else {
                withAnimation(.easeInOut(duration: 0.5)) { trim = 1 }
                try? await Task.sleep(for: .milliseconds(450))
                withAnimation(.easeIn(duration: 0.25)) { fill = 1 }
            }
            try? await Task.sleep(for: .milliseconds(300))
            withAnimation(.easeIn(duration: 0.35)) { out = true }
            try? await Task.sleep(for: .milliseconds(380))
            shown = false
        }
    }
}

/// Shown once to someone new, before they connect a mail account.
struct WelcomeView: View {
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 48) {
                    (Text("Welcome to\n").foregroundStyle(brandBlue) + Text(appName)).font(.mbDisplay(34))
                        .accessibilityAddTraits(.isHeader)
                    VStack(alignment: .leading, spacing: 32) {
                        row("list.bullet.rectangle", "Look first", "See your inbox as a list. Archive or trash any message by itself.")
                        row("tray.and.arrow.down", "Or clear it all", "One button files machine mail into folders and archives mail from people.")
                        row("arrow.uturn.backward.circle", "Nothing gets lost", "Clear inbox never deletes. Only Trash does, and only when you press it.")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 88).padding(.bottom, 24)
            }
            .scrollBounceBehavior(.basedOnSize)
            VStack(alignment: .leading, spacing: 4) {
                Text("Your mail is read only when you open \(appName) or press a button.").foregroundStyle(.secondary)
                Link("See how your data is managed", destination: URL(string: "https://mailbag.jaybulb.com/privacy")!)
            }
            .font(.mb(.footnote)).padding(.bottom, 16)
            Button(action: done) { Text("Continue").font(.mb(.headline, .semibold)).frame(maxWidth: .infinity, minHeight: 36) }
                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large)
                .keyboardShortcut(.defaultAction)
                .accessibilityIdentifier("continue")
        }
        .padding(.horizontal, 32).padding(.bottom, 32)
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(openingBackground.ignoresSafeArea())
    }

    private func row(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 16) {
            Image(systemName: symbol).font(.title).foregroundStyle(brandBlue).frame(width: 44).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.mb(.headline, .semibold))
                Text(text).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
