import UIKit

/// The page of a question's pictures: one page for each point, side by side, under words and buttons that stand still.
final class DeckView: UIView, UIScrollViewDelegate {
    enum Phase { case opening, open, held, leaving, gone }

    let pages: PicturePages
    var say: (String) -> Void = { _ in }
    var facts = DeckFacts()
    var phase = Phase.opening
    let veil = DeckVeil(frame: .zero)
    let head = DeckHead(frame: .zero)
    let pager = DeckPager()
    /// Stands still over the pages while they turn. A swipe that starts on its buttons still turns the page.
    let still = PassingView()
    /// The words, the buttons and the segments, which a tap hides.
    let calm = DeckCalm()
    let segments = DeckSegments()
    var leaves: [Int: PictureLeaf] = [:]
    /// The page on screen, or the one it is turning to.
    var here = 0
    static let gap: CGFloat = 20

    // The flight, in PictureFlight.swift.
    var card: PictureCard?
    var cover: PictureCard?
    var flight = Spring([0, 0, 0, 0, 0, 0, 0, 0], near: 0.4)
    let flightClock = FrameClock()
    var row = ""
    weak var outStack: PictureStackView?
    var lastStack: PictureShape?
    var hasLanded = false

    // The touches, in PictureHand.swift, and the room for a comment's field, in PictureTyping.swift.
    var isBareByTap = false
    var saidBare = false
    var firstTap: (time: Double, place: CGPoint)?
    var hold: PictureHold?
    var hasTickedClose = false
    let turnClock = FrameClock()
    var turn = Spring([0], near: 0.3)
    var ticksAt: Int?
    var isTurnByHand = false
    var isFingerDown = false
    var isCaught = false
    /// The page to turn to after an answer, once its mark has shown and no finger holds the page.
    var owed: Int?
    var dueTurn: DispatchWorkItem?
    var touchedAt: TimeInterval = 0
    /// A touch that began before this is no tap: it ends a double tap that has done its work, or was held too long for one.
    var deafUntil: TimeInterval = 0
    var lastPress: (button: UIView, time: TimeInterval)?
    var okTicked: Int?
    var keyboardTop: CGFloat?
    /// How far the words of a point with no picture have gone up for the field.
    var typingLift: CGFloat = 0
    var holdPress = UILongPressGestureRecognizer()
    var closeDrag = UIPanGestureRecognizer()
    var edgeDrag = UIScreenEdgePanGestureRecognizer()

    /// The page a finger turned to, until the Contract hears of it. It redraws its page then, so that waits for the pictures to rest.
    private var untoldPage: Int?
    /// Where the pager was last, when, and its points a second.
    private(set) var drift: (x: CGFloat, time: TimeInterval, speed: CGFloat) = (0, 0, 0)
    private var saidBroken: Set<String> = []
    /// How many pages on each side are ready.
    private var reach = 2
    private var sentPages: [Int] = []
    /// Each point's words in a view of their own, since Exact sets the opacity and place of its views again as it draws.
    private(set) var wordHolders: [Int: PassingView] = [:]
    private var laidOut = CGSize.zero
    private var quieted: [WeakScroll] = []

    init(_ pages: PicturePages) {
        self.pages = pages
        super.init(frame: .zero)
        clipsToBounds = true
        accessibilityIdentifier = "picture-deck"
        veil.alpha = 0
        addSubview(veil)
        pager.isPagingEnabled = true
        pager.showsHorizontalScrollIndicator = false
        pager.contentInsetAdjustmentBehavior = .never
        pager.scrollsToTop = false
        pager.delaysContentTouches = false
        pager.alwaysBounceHorizontal = true
        pager.delegate = self
        pager.hideEdgeEffects()
        addSubview(pager)
        pager.addSubview(still)
        still.layer.zPosition = 1
        still.addSubview(head)
        still.addSubview(calm)
        calm.addSubview(segments)
        calm.alpha = 0
        calm.refuses = { [weak self] in
            self?.takeOverTurn(for: $0)
            return self?.refuses($0, at: $1) ?? false
        }
        segments.turned = { [weak self] in _ = self?.turnBy($0) }
        pager.turned = { [weak self] in self?.turnBy($0) ?? false }
        pages.parts.resized = { [weak self] in self?.setNeedsLayout() }
        flightClock.tick = { [weak self] in self?.fly($0) }
        turnClock.tick = { [weak self] in self?.turnOn($0) }
        takeTouches()
        followKeyboard()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    var leaf: PictureLeaf? { leaves[here] }
    var pageWidth: CGFloat { bounds.width + Self.gap }
    func pageX(_ i: Int) -> CGFloat { CGFloat(i) * pageWidth }
    var point: DeckFacts.Point? { facts.points.indices.contains(here) ? facts.points[here] : nil }

    // MARK: Facts

    func changed(to next: DeckFacts) {
        let isFirst = facts.points.isEmpty
        let was = facts
        facts = next
        row = next.row
        segments.show(next.points)
        guard !next.points.isEmpty else { return }
        if isFirst {
            here = max(0, next.at)
            pager.contentOffset.x = pageX(here)
        }
        let hasOkayed = !isFirst && was.points.indices.contains(here) && next.points.indices.contains(here)
            && was.points[here].mark != "ok" && next.points[here].mark == "ok"
        if hasOkayed { okayed() }
        let hasCommented = was.isTyping && !next.isTyping
        // A page that comes with an answer is the next one to see, and not word of an earlier swipe.
        if hasOkayed || hasCommented { sentPages.removeAll() }
        follow(next.at, from: was.at, after: hasCommented ? 0.45 : !hasOkayed ? 0 : okTicked == nil ? 0.2 : 0.34)
        fill()
        setNeedsLayout()
        if was.isTyping != next.isTyping { typingChanged() }
        if isFirst { arrive() }
        if was.leaving == "", next.leaving != "" { leave(isSent: next.leaving == "sent") }
        if was.leaving != "", next.leaving == "", phase == .leaving { comeBack() }
    }

    /// Goes to the page the shared rules chose, unless that is an answer to a page turned by hand earlier.
    /// It waits for the mark of an OK to land, or for the keyboard to leave and the comment to show.
    private func follow(_ at: Int, from was: Int, after wait: Double) {
        guard untoldPage == nil else { return }
        if at == here { dropOwed() }
        if at != was, let known = sentPages.lastIndex(of: at) {
            sentPages.removeSubrange(0 ... known)
            return
        }
        guard sentPages.isEmpty, at != here, at != owed, !pager.isDragging, facts.points.indices.contains(at) else { return }
        dropOwed()
        guard wait > 0 || isFingerDown else { return turnTo(at) }
        owed = at
        let due = DispatchWorkItem { [weak self] in
            self?.dueTurn = nil
            self?.turnOwed()
        }
        dueTurn = due
        DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: due)
    }

    func dropOwed() {
        dueTurn?.cancel()
        dueTurn = nil
        owed = nil
    }

    /// The page on screen is `i`. That takes the place of a turn the shared rules asked for.
    func tellPage(_ i: Int) {
        guard i != here || (i != facts.at && sentPages.isEmpty && untoldPage == nil && owed == nil) else { return }
        dropOwed()
        here = i
        untoldPage = i
        fill()
        showCalm()
    }

    /// Runs before anything else is said of the page, and once the pictures rest.
    func tellUntold() {
        guard let i = untoldPage else { return }
        untoldPage = nil
        guard i != facts.at || !sentPages.isEmpty else { return }
        sentPages.append(i)
        say("at:\(i)")
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.sentPages.removeAll() }
    }

    /// Makes the pages near the one on screen, and reads their pictures before they are needed.
    private func fill() {
        guard phase != .gone else { return }
        let near = facts.points.indices.filter { abs($0 - here) <= reach }.sorted { abs($0 - here) < abs($1 - here) }
        pages.store.keep(Set(near.flatMap { [facts.points[$0].picture, facts.points[$0].before] }))
        for (i, leaf) in leaves where !near.contains(i) {
            leaf.removeFromSuperview()
            leaves[i] = nil
        }
        for i in near {
            let point = facts.points[i]
            let leaf = leaves[i] ?? make(i)
            leaf.show(point, showsBefore: facts.showsBefore && i == here)
            leaf.accessibilityElementsHidden = i != here
            pages.store.load(point.picture != "" ? point.picture : point.before, .glow) { [weak self] _ in self?.shade() }
        }
        shade()
    }

    /// Lets go of all but the pictures beside the one on screen, when iOS is short of memory.
    func spare() {
        reach = 1
        leaves.values.forEach { $0.dropSharp() }
        pages.store.dropSharp()
        fill()
    }

    /// Lets go of every picture once the page has closed.
    func empty() {
        leaves.values.forEach { $0.removeFromSuperview() }
        leaves = [:]
        veil.show(nil, nil, share: 0)
        pages.dropUnused()
    }

    /// Says once that iOS cannot draw a picture. The Contract then says so on the page.
    func cannotDraw(_ name: String) {
        guard saidBroken.insert(name).inserted else { return }
        DispatchQueue.main.async { [weak self] in self?.say("broken:\(name)") }
    }

    private func make(_ i: Int) -> PictureLeaf {
        let leaf = PictureLeaf(index: i, store: pages.store)
        leaf.deck = self
        leaf.frame = CGRect(x: pageX(i), y: 0, width: bounds.width, height: bounds.height)
        leaves[i] = leaf
        pager.insertSubview(leaf, belowSubview: still)
        leaf.zoom.panGestureRecognizer.require(toFail: edgeDrag)
        takePin(of: leaf)
        if card != nil, i == here { leaf.alpha = 0 }
        return leaf
    }

    // MARK: Layout

    func partsChanged() { setNeedsLayout() }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0 else { return }
        if let chrome = pages.parts.chrome, chrome.superview !== calm, phase != .gone {
            calm.addSubview(chrome)
            quietList()
        }
        holdWords()
        if laidOut != bounds.size {
            if laidOut != .zero, phase == .open, !facts.isTyping { hideWhileRotating() }
            laidOut = bounds.size
            veil.frame = bounds
            pager.frame = CGRect(x: 0, y: 0, width: pageWidth, height: bounds.height)
            pager.contentOffset.x = pageX(here)
        }
        pager.contentSize = CGSize(width: pageWidth * CGFloat(max(1, facts.points.count)), height: bounds.height)
        calm.frame = bounds
        head.frame = CGRect(x: 0, y: 0, width: bounds.width, height: safeArea.top + 76)
        for holder in wordHolders.values {
            holder.bounds = bounds
            holder.center = CGPoint(x: bounds.midX, y: bounds.midY)
        }
        let safe = safeArea
        let side = max(16, max(safe.left, safe.right))
        segments.frame = CGRect(x: side, y: safe.top + 4, width: bounds.width - side * 2, height: 3)
        for (i, leaf) in leaves {
            leaf.bounds = bounds
            leaf.center = CGPoint(x: pageX(i) + bounds.midX, y: bounds.midY)
            if !facts.isTyping || leaf.room == .zero { leaf.place(in: room(for: i)) }
        }
        scrolled()
        if phase == .opening { aimAtPage() }
        if facts.isTyping { makeRoom(for: 0.2, curve: 7) }
    }

    /// Exact breaks the words into their new lines at once, so they stay out of sight until the phone has turned.
    private func hideWhileRotating() {
        let time = max(0.3, UIView.inheritedAnimationDuration)
        UIView.animate(withDuration: 0.08, delay: 0, options: [.overrideInheritedDuration, .overrideInheritedCurve, .beginFromCurrentState]) { self.calm.alpha = 0 }
        DispatchQueue.main.asyncAfter(deadline: .now() + time) { [weak self] in self?.showCalm() }
    }

    private func holdWords() {
        guard phase != .gone, pages.parts.chrome?.superview === calm else { return }
        for (i, words) in pages.parts.allWords where words.superview !== wordHolders[i] || wordHolders[i] == nil {
            let holder = wordHolders[i] ?? PassingView()
            wordHolders[i] = holder
            calm.insertSubview(holder, at: 0)
            holder.addSubview(words)
        }
        for (i, holder) in wordHolders where pages.parts.words(at: i) == nil {
            holder.removeFromSuperview()
            wordHolders[i] = nil
        }
    }

    var safeArea: UIEdgeInsets { window?.safeAreaInsets ?? safeAreaInsets }

    /// What the words leave of the screen, where the whole picture is as large as it can be.
    func room(for i: Int) -> CGRect {
        let safe = safeArea
        let top = safe.top + 17
        guard let words = pages.parts.words(at: i), words.bounds.height > 1 else {
            let foot = safe.bottom + (facts.isSideways ? 12 : 190)
            return CGRect(x: 0, y: top, width: bounds.width, height: max(80, bounds.height - top - foot))
        }
        let place = CGRect(x: words.center.x - words.bounds.width / 2, y: words.center.y - words.bounds.height / 2, width: words.bounds.width, height: words.bounds.height)
        guard facts.isSideways else { return CGRect(x: 0, y: top, width: bounds.width, height: max(80, place.minY - 14 - top)) }
        return CGRect(x: safe.left, y: top, width: max(80, place.minX - 20 - safe.left), height: max(80, bounds.height - top - max(12, safe.bottom)))
    }

    // MARK: Turning

    var progress: CGFloat { pageWidth > 0 ? pager.contentOffset.x / pageWidth : 0 }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        let now = CACurrentMediaTime(), x = pager.contentOffset.x
        if now - drift.time > 0.004 { drift = (x, now, (x - drift.x) / max(0.008, now - drift.time)) }
        scrolled()
        // VoiceOver can turn the page with no finger on it.
        let isMoved = !pager.isDragging && !pager.isDecelerating && !turnClock.isRunning && nearest != here && abs(pager.contentOffset.x - pageX(nearest)) < 1
        if isMoved, phase == .open { DispatchQueue.main.async { [weak self] in self?.turned() } }
        guard let at = ticksAt, abs(pager.contentOffset.x - pageX(at)) < 6 else { return }
        ticksAt = nil
        pages.ticks.pageSettled()
    }

    func scrolled() {
        still.frame = CGRect(x: pager.contentOffset.x, y: 0, width: bounds.width, height: bounds.height)
        segments.follow(progress)
        for (i, words) in wordHolders {
            let off = CGFloat(i) - progress
            let isTypedOver = facts.isTyping && i == here && leaf?.hasPicture == true
            words.alpha = isTypedOver || abs(off) >= 1 ? 0 : 1
            if phase != .held { words.transform = CGAffineTransform(translationX: off * pageWidth, y: i == here ? typingLift : 0) }
            words.isUserInteractionEnabled = !isTypedOver && abs(off) < 0.5
            words.accessibilityElementsHidden = i != here
        }
        shade()
    }

    func shade() {
        guard !facts.points.isEmpty else {
            if let card { veil.show(pages.store.image(card.name, .glow), nil, share: 0) }
            return
        }
        let at = min(max(0, progress), CGFloat(facts.points.count - 1))
        let first = Int(at.rounded(.down))
        veil.show(glow(first), glow(first + 1), share: at - CGFloat(first))
    }

    private func glow(_ i: Int) -> UIImage? {
        guard facts.points.indices.contains(i) else { return nil }
        let point = facts.points[i]
        return pages.store.image(point.picture != "" ? point.picture : point.before, .glow)
    }

    // MARK: The list under the page

    private struct WeakScroll {
        weak var view: UIScrollView?
    }

    /// A tap on the status bar scrolls no list under the page.
    private func quietList() {
        guard quieted.isEmpty, let window else { return }
        quieted = window.descendants(of: UIScrollView.self).filter { $0.scrollsToTop && !$0.isDescendant(of: self) }.map { WeakScroll(view: $0) }
        quieted.forEach { $0.view?.scrollsToTop = false }
        pages.parts.stage?.accessibilityViewIsModal = true
    }

    func freeList() {
        quieted.forEach { $0.view?.scrollsToTop = true }
        quieted = []
        pages.parts.stage?.accessibilityViewIsModal = false
    }

    // MARK: VoiceOver

    func turnBy(_ step: Int) -> Bool {
        guard phase == .open, facts.points.indices.contains(here + step) else { return false }
        turnTo(here + step, isByHand: true)
        tellUntold()
        UIAccessibility.post(notification: .pageScrolled, argument: segments.words(for: here))
        return true
    }

    /// Takes VoiceOver along from a page that has left the screen.
    func moveFocus() {
        guard let focused = UIAccessibility.focusedElement(using: .notificationVoiceOver) as? UIView else { return }
        let isLeft = leaves.contains { $0.key != here && focused.isDescendant(of: $0.value) } || wordHolders.contains { $0.key != here && focused.isDescendant(of: $0.value) }
        guard isLeft else { return }
        UIAccessibility.post(notification: .layoutChanged, argument: leaf?.hasPicture == true ? leaf?.sheet : wordHolders[here])
    }

    override func accessibilityPerformEscape() -> Bool {
        say("back")
        return true
    }

    func end() {
        phase = .gone
        flightClock.stop()
        turnClock.stop()
        dueTurn?.cancel()
        empty()
        freeList()
        outStack?.takeFront(out: false)
        outStack = nil
        card?.removeFromSuperview()
        removeFromSuperview()
        NotificationCenter.default.removeObserver(self)
    }
}

/// Lets a swipe start on the page's buttons, but not in the comment's field.
final class DeckPager: UIScrollView {
    var turned: (Int) -> Bool = { _ in false }

    override func touchesShouldCancel(in view: UIView) -> Bool { !(view is UITextView) }

    /// A swipe of three fingers with VoiceOver.
    override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
        switch direction {
        case .right, .next: turned(1)
        case .left, .previous: turned(-1)
        default: false
        }
    }
}

/// Holds the words and buttons over the pictures.
final class DeckCalm: PassingView {
    var refuses: (UIView, TimeInterval) -> Bool = { _, _ in false }
    /// Until then every touch goes to the picture.
    var passesUntil: TimeInterval = 0
    /// Takes a touch that a button may not have.
    let dead = UIControl()

    override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(dead)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let hit = super.hitTest(point, with: event), let time = event?.timestamp else { return super.hitTest(point, with: event) }
        guard time >= passesUntil else { return nil }
        return refuses(hit, time) ? dead : hit
    }
}

/// Passes on every touch that none of its views takes.
class PassingView: UIView {
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit === self ? nil : hit
    }
}
