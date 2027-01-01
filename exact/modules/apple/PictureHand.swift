import UIKit
import UIKit.UIGestureRecognizerSubclass

/// What a finger that drags the page down holds.
struct PictureHold {
    /// The place on the picture under the finger, from its middle.
    let grip: CGVector
    let middle: CGPoint, size: CGSize
    let began: CGPoint
    let shade: Double, isCard: Double
}

/// Tells when a finger comes down or leaves, and takes nothing from the views under it.
final class TouchWatch: UIGestureRecognizer {
    var came: (UITouch?) -> Void = { _ in }
    var left: () -> Void = {}
    private var fingers = 0

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if fingers == 0 { came(touches.first) }
        fingers += touches.count
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches.count) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches.count) }

    private func lift(_ count: Int) {
        fingers = max(0, fingers - count)
        guard fingers == 0 else { return }
        left()
        state = .failed
    }

    override func reset() {
        guard fingers > 0 else { return }
        fingers = 0
        left()
    }
}

extension DeckView: UIGestureRecognizerDelegate {
    func takeTouches() {
        let watch = TouchWatch()
        watch.cancelsTouchesInView = false
        watch.delaysTouchesEnded = false
        watch.delegate = self
        watch.came = { [weak self] in self?.fingerCame($0) }
        watch.left = { [weak self] in self?.fingerLeft() }
        addGestureRecognizer(watch)

        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        tap.name = "tap"
        pager.addGestureRecognizer(tap)

        takeHold()
        tap.require(toFail: holdPress)

        edgeDrag.addTarget(self, action: #selector(dragged))
        edgeDrag.edges = .left
        edgeDrag.delegate = self
        addGestureRecognizer(edgeDrag)
        closeDrag.addTarget(self, action: #selector(dragged))
        closeDrag.maximumNumberOfTouches = 1
        closeDrag.delegate = self
        addGestureRecognizer(closeDrag)
        pager.panGestureRecognizer.require(toFail: edgeDrag)
    }

    // MARK: Which touches count

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        recognizer is TouchWatch
    }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard recognizer === holdPress || recognizer.name == "tap" else { return true }
        guard let view = touch.view else { return true }
        if view is PicturePin { return false }
        guard view.isDescendant(of: calm) else { return true }
        guard recognizer !== holdPress else { return false }
        return isOnWords(view) && button(at: view) == nil
    }

    private func isOnWords(_ view: UIView) -> Bool { pages.parts.allWords.contains { view.isDescendant(of: $0.1) } }

    /// Whether `view` belongs to one point, as Close and Send do not.
    private func isOfPoint(_ view: UIView) -> Bool { isOnWords(view) || pages.parts.dock.map(view.isDescendant) == true }

    private func button(at view: UIView) -> UIView? {
        guard view.isDescendant(of: calm) else { return nil }
        var next: UIView? = view
        while let here = next, here !== calm {
            if here is UIControl || here.accessibilityTraits.contains(.button) { return here }
            next = here.superview
        }
        return nil
    }

    /// Whether a button takes no touch now. It acts on the point on screen, and that is not the Contract's while a turn
    /// after an answer has not passed half way. The second press of a quick two would answer twice.
    func refuses(_ view: UIView, at time: TimeInterval) -> Bool {
        guard let button = button(at: view), isOfPoint(view) else { return false }
        if let last = lastPress, last.button === button, time - last.time < Self.doubleTap { return true }
        return isAnswerTurning && nearest != (owed ?? here)
    }

    override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        if recognizer === edgeDrag { return phase != .gone && !facts.isTyping }
        if recognizer === holdPress {
            let canPin = canPin
            if !canPin, !facts.isTyping { deafUntil = CACurrentMediaTime() }
            return canPin
        }
        guard recognizer === closeDrag else { return true }
        let speed = closeDrag.velocity(in: self)
        let isDown = speed.y > 0 && speed.y > abs(speed.x) * 1.2
        guard phase != .gone, !facts.points.isEmpty else { return false }
        if phase == .leaving || phase == .opening { return isDown || phase == .leaving }
        guard isDown, leaf?.isZoomed != true, !turnClock.isRunning, !isCaught, !pager.isDragging else { return false }
        if facts.isTyping {
            say("leave-field")
            return false
        }
        let place = closeDrag.location(in: calm)
        let isInScrolledWords = pages.parts.words(at: here).map { words in
            words.convert(words.bounds, to: calm).contains(place) && ([words as? UIScrollView].compactMap { $0 } + words.descendants(of: UIScrollView.self)).contains { $0.contentOffset.y > 0.5 }
        } ?? false
        return !isInScrolledWords
    }

    /// Whether a hold may put a pin: the page rests, no turn is due, and the finger is on the picture.
    private var canPin: Bool {
        let isTurning = owed != nil || turnClock.isRunning || isCaught || pager.isDragging || pager.isDecelerating
        guard phase == .open, !facts.isTyping, !isTurning, let leaf else { return false }
        return leaf.spot(at: holdPress.location(in: leaf)) != nil
    }

    // MARK: Turning

    private func fingerCame(_ touch: UITouch?) {
        pages.ticks.ready()
        touchedAt = touch?.timestamp ?? CACurrentMediaTime()
        guard touch?.view !== calm.dead else { return }
        if let button = touch?.view.flatMap(button) {
            lastPress = (button, touchedAt)
            guard isOfPoint(button) else { return }
            // The picture that fills most of the screen is the one a button means, so a turn by hand ends there.
            if !isAnswerTurning, nearest != here {
                if turnClock.isRunning { settleNear(speed: turn.speed[0]) } else { tellPage(nearest) }
            }
            tellUntold()
            // The page can lag behind the pictures, so each press names the one it is for.
            return say("on:\(here)")
        }
        isFingerDown = true
        guard turnClock.isRunning else { return }
        turnClock.stop()
        isCaught = true
    }

    private func fingerLeft() {
        isFingerDown = false
        // A tap that ends here acts first.
        DispatchQueue.main.async { [self] in
            guard !isFingerDown else { return }
            let wasCaught = isCaught
            isCaught = false
            guard !pager.isDragging, !pager.isDecelerating, !turnClock.isRunning else { return }
            if !wasCaught { turnOwed() } else if isTurnByHand { settleNear(speed: 0) } else { turnTo(here) }
        }
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        isCaught = false
        turnClock.stop()
        if facts.isTyping { say("leave-field") }
    }

    func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset target: UnsafeMutablePointer<CGPoint>) {
        let next = clamped(Int((target.pointee.x / pageWidth).rounded()))
        if next != here { ticksAt = next }
        tellPage(next)
    }

    func clamped(_ i: Int) -> Int { min(max(0, i), max(0, facts.points.count - 1)) }

    /// UIKit keeps a touch that lands while the pager still moves, and no button hears of it. The turn goes on without UIKit.
    func takeOverTurn(for view: UIView) {
        guard pager.isDecelerating, button(at: view) != nil else { return }
        let at = here
        pager.setContentOffset(pager.contentOffset, animated: false)
        turnTo(at, speed: drift.speed, isByHand: true)
    }

    /// The page whose picture fills most of the screen.
    var nearest: Int { clamped(Int(progress.rounded())) }

    /// Whether the page is about to turn, or turns, because of an answer.
    private var isAnswerTurning: Bool { owed != nil || ((turnClock.isRunning || isCaught) && !isTurnByHand) }

    /// Makes the turn that an answer asked for, unless a finger holds the page. It then waits for the finger to leave.
    func turnOwed() {
        guard let at = owed, dueTurn == nil, !isFingerDown, phase == .open, !pager.isDragging, !pager.isDecelerating else { return }
        owed = nil
        turnTo(at)
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { turned() }
    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { turned() }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate: Bool) {
        if !willDecelerate { turned() }
    }

    func turnTo(_ i: Int, speed: CGFloat = 0, isByHand: Bool = false) {
        isTurnByHand = isByHand
        if isByHand {
            if i != here { ticksAt = i }
            tellPage(i)
        } else {
            here = i
            DispatchQueue.main.async { [self] in say("on:\(here)") }
        }
        guard !UIAccessibility.isReduceMotionEnabled || isByHand else {
            UIView.transition(with: self, duration: 0.18, options: [.transitionCrossDissolve, .allowUserInteraction]) { self.pager.contentOffset.x = self.pageX(i) }
            return turned()
        }
        turn = Spring([pager.contentOffset.x], near: 0.3)
        turn.speed = [speed]
        turn.stiffness = 210
        turn.damping = 28
        turn.target = [pageX(i)]
        turnClock.start()
    }

    func turnOn(_ passed: Double) {
        let isDone = turn.step(min(Self.longestStep, passed))
        pager.contentOffset.x = turn.x[0]
        guard isDone else { return }
        turnClock.stop()
        turned()
    }

    private func settleNear(speed: CGFloat) {
        turnTo(nearest, speed: speed, isByHand: true)
    }

    /// The pictures rest. Whatever turned the page, the Contract hears which point is on screen.
    func turned() {
        tellPage(nearest)
        for (i, leaf) in leaves where i != here {
            leaf.zoomOut(isAnimated: false)
            leaf.dropSharp()
        }
        if leaf?.isZoomed != true { pages.store.dropSharp() }
        tellUntold()
        showCalm()
        tellBare()
        setNeedsLayout()
        moveFocus()
        turnOwed()
    }

    // MARK: Zooming

    func zoomBegan(_ leaf: PictureLeaf) {
        // A look at the picture takes the place of the turn after an answer.
        if owed != nil {
            dropOwed()
            tellPage(here)
        }
        leaf.sharpen()
        showCalm()
    }

    func zoomEnded(_ leaf: PictureLeaf, isZoomed: Bool) {
        if !isZoomed { isBareByTap = false }
        tellUntold()
        showCalm()
        tellBare()
    }

    func hasPage(beside i: Int, onRight: Bool) -> Bool { facts.points.indices.contains(onRight ? i + 1 : i - 1) }

    func handOver(_ over: CGFloat) { pager.contentOffset.x = pageX(here) + over }

    func endHandOver(speed: CGFloat) {
        let over = pager.contentOffset.x - pageX(here)
        let isTurned = abs(over) > pageWidth * 0.4 || (abs(speed) > 300 && speed * over > 0)
        turnTo(clamped(isTurned ? here + (over > 0 ? 1 : -1) : here), speed: speed, isByHand: true)
    }

    // MARK: Hiding the words and buttons

    var isBare: Bool {
        let isZooming = leaf.map { $0.isZoomed || $0.isPinched } ?? false
        let isHidden = isBareByTap && leaf?.isEmpty != true
        return !facts.isTyping && (isHidden || isZooming)
    }

    /// The fade starts on the frame of the first tap, and starts slowly, so that a second tap finds the page as it was.
    func showCalm(isTap: Bool = false) {
        guard phase == .open else { return }
        let isBare = isBare
        let pinAlpha: CGFloat = isBareByTap && !facts.isTyping ? 0 : 1
        calm.isUserInteractionEnabled = !isBare
        UIView.animate(withDuration: isBare ? (isTap ? 0.26 : 0.12) : 0.18, delay: 0, options: [isBare && isTap ? .curveEaseIn : .curveEaseOut, .beginFromCurrentState, .allowUserInteraction]) {
            self.calm.alpha = isBare ? 0 : 1
            self.veil.setBare(isBare)
            self.head.alpha = self.facts.isTyping && self.leaf?.hasPicture == true ? 1 : 0
            self.leaf?.pin.alpha = pinAlpha
        }
    }

    func tellBare() {
        guard saidBare != isBare else { return }
        saidBare = isBare
        say("bare:\(isBare ? 1 : 0)")
    }

    // MARK: Taps

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        guard phase == .open || phase == .opening, touchedAt >= deafUntil else { return }
        guard !isAnswerTurning else {
            firstTap = nil
            return
        }
        tellPage(nearest)
        let place = tap.location(in: self)
        let now = CACurrentMediaTime()
        if let first = firstTap, touchedAt - first.time < Self.doubleTap, hypot(place.x - first.place.x, place.y - first.place.y) < 48 {
            firstTap = nil
            return okay(at: place)
        }
        // The words and buttons come back under the finger, so the second touch of a double tap goes past them.
        if isBare || facts.isTyping { calm.passesUntil = now + Self.doubleTap }
        if facts.isTyping {
            deafUntil = now + Self.doubleTap
            return say("leave-field")
        }
        if let leaf, leaf.isZoomed {
            firstTap = nil
            deafUntil = now + Self.doubleTap
            isBareByTap = false
            leaf.zoomOut()
            showCalm()
            return tellBare()
        }
        firstTap = (now, place)
        isBareByTap.toggle()
        showCalm(isTap: true)
        guard isBareByTap else { return tellBare() }
        // The status bar goes with a redraw of the page, which waits until no second tap can come.
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.doubleTap) { [weak self] in self?.tellBare() }
    }

    private static let doubleTap = 0.28

    private func okay(at place: CGPoint) {
        isBareByTap.toggle()
        showCalm()
        guard let point, let leaf, point.canOk || point.mark == "ok" else { return }
        guard !point.hasComment else { return keepComment() }
        OkMark.land(on: leaf, at: convert(place, to: leaf))
        guard point.mark != "ok" else { return pages.ticks.okayed() }
        okTicked = here
        tickOk()
        tellUntold()
        say("ok:\(here)")
    }

    /// A comment is never lost to a gesture. The words nod instead.
    private func keepComment() {
        pages.ticks.keptComment()
        guard !UIAccessibility.isReduceMotionEnabled, let words = wordHolders[here] else { return }
        let nod = CAKeyframeAnimation(keyPath: "transform.translation.x")
        nod.values = [0, -7, 5, -3, 0]
        nod.duration = 0.34
        nod.isAdditive = true
        words.layer.add(nod, forKey: "nod")
    }

    private func tickOk() {
        let isLast = facts.points.enumerated().allSatisfy { $0.offset == here || $0.element.isAnswered }
        if isLast { pages.ticks.lastAnswered() } else { pages.ticks.okayed() }
    }

    /// An OK has reached the page. One from the button has no mark or haptic yet.
    func okayed() {
        defer { DispatchQueue.main.async { self.okTicked = nil } }
        guard okTicked != here else { return }
        tickOk()
        guard let leaf, leaf.hasPicture else { return }
        let seen = leaf.shownRect.intersection(leaf.bounds)
        OkMark.land(on: leaf, at: CGPoint(x: seen.midX, y: seen.midY))
    }

    // MARK: Dragging the page closed

    private static let closes: CGFloat = 110

    @objc private func dragged(_ drag: UIPanGestureRecognizer) {
        let place = drag.location(in: self)
        switch drag.state {
        case .began: take(at: place, drag)
        case .changed: carry(to: place)
        case .ended, .cancelled:
            guard let hold, phase == .held else { return }
            self.hold = nil
            let speed = drag.velocity(in: self)
            let moved = CGVector(dx: place.x - hold.began.x, dy: place.y - hold.began.y)
            let far = drag === edgeDrag ? moved.dx : moved.dy
            let fast = drag === edgeDrag ? speed.x : speed.y
            let isClosing = drag.state == .ended && (fast > 600 || (far > Self.closes && fast > -200))
            flight.speed[0] = Double(speed.x)
            flight.speed[1] = Double(speed.y)
            if isClosing {
                say("back")
                leave()
            } else {
                if facts.leaving != "" { say("stay") }
                comeBack()
            }
        default: return
        }
    }

    private func take(at place: CGPoint, _ drag: UIPanGestureRecognizer) {
        guard phase != .gone else { return }
        if phase == .open {
            flight.rest(at: [bounds.midX, bounds.midY, bounds.width, bounds.height, 0, 300, 300, 300].map { Double($0) })
            liftLeaf()
        }
        flightClock.stop()
        phase = .held
        hasTickedClose = false
        let shape = shape
        let moved = drag.translation(in: self)
        let began = CGPoint(x: place.x - moved.x, y: place.y - moved.y)
        hold = PictureHold(
            grip: CGVector(dx: (began.x - shape.middle.x) / shape.size.width, dy: (began.y - shape.middle.y) / shape.size.height),
            middle: shape.middle, size: shape.size, began: began, shade: flight.x[5], isCard: flight.x[4]
        )
        if card != nil, let stack = pages.stack(for: row, in: self) {
            outStack = stack
            stack.takeFront(out: true)
        }
        carry(to: place)
    }

    private func carry(to place: CGPoint) {
        guard let hold, phase == .held else { return }
        let far = hypot(place.x - hold.began.x, place.y - hold.began.y)
        let scale = 1 - 0.36 * (1 - exp(-far / 380))
        let size = CGSize(width: hold.size.width * scale, height: hold.size.height * scale)
        let middle = CGPoint(x: place.x - hold.grip.dx * size.width, y: place.y - hold.grip.dy * size.height)
        let isCard = max(hold.isCard, 300 * Double(min(1, far / 180)))
        let shade = hold.shade * Double(1 - 0.72 * min(1, far / 320))
        let calm = 300 * Double(max(0, 1 - far / 90))
        flight.rest(at: [Double(middle.x), Double(middle.y), Double(size.width), Double(size.height), isCard, shade, calm, 300])
        drawFlight()
        let isPast = far > Self.closes
        if isPast, !hasTickedClose { pages.ticks.wouldClose() }
        hasTickedClose = isPast || (hasTickedClose && far > Self.closes - 24)
    }
}
