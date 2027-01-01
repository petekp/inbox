import UIKit

/// Room for a comment's field: the page moves up as the keyboard comes.
extension DeckView {
    func followKeyboard() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(keyboardMoves), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardMoves), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    @objc private func keyboardMoves(_ note: Notification) {
        let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect ?? .zero
        let isLeaving = note.name == UIResponder.keyboardWillHideNotification || end.minY >= bounds.height - 1
        keyboardTop = isLeaving ? nil : end.minY
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        let curve = note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt ?? 7
        makeRoom(for: duration, curve: curve)
    }

    func typingChanged() {
        showCalm()
        tellBare()
        // The buttons go down over the words' place with the keyboard, and the words come after them.
        UIView.animate(withDuration: facts.isTyping ? 0.1 : 0.16, delay: facts.isTyping ? 0 : 0.27, options: [.beginFromCurrentState, .allowUserInteraction]) { self.scrolled() }
        if !facts.isTyping { makeRoom(for: 0.25, curve: 7) }
    }

    /// Moves the picture clear of the field. One with a pin keeps its size. One too tall for the room shrinks.
    func makeRoom(for duration: Double, curve: UInt) {
        guard let leaf else { return }
        var next = CGAffineTransform.identity
        var lift: CGFloat = 0
        if facts.isTyping, let keyboardTop {
            let field = (pages.parts.dock?.bounds.height ?? 80) - safeArea.bottom
            // Below the buttons at the top, which stand beside the picture when the phone lies on its side.
            let top = safeArea.top + (facts.isSideways ? 17 : 66)
            let foot = keyboardTop - max(56, field) - 16
            if !leaf.hasPicture {
                lift = wordsLift(from: safeArea.top + 72, to: foot)
            } else if let spot = leaf.pin.spot, !leaf.pin.isHidden {
                let box = leaf.shownRect
                let isMoved = leaf.transform != .identity
                let y = isMoved ? leaf.pinRest.y : box.minY + CGFloat(spot.y) * box.height
                next = CGAffineTransform(translationX: 0, y: pinLift(of: y, in: box, from: top, to: foot))
            } else if leaf.rest.height > 0, !leaf.isZoomed {
                let scale = min(1, max(0.2, (foot - top) / leaf.rest.height))
                let middle = (top + foot) / 2
                let isInside = leaf.rest.maxY <= foot
                next = isInside ? .identity : CGAffineTransform(translationX: (bounds.midX - leaf.rest.midX) * scale, y: middle - bounds.midY - (leaf.rest.midY - bounds.midY) * scale).scaledBy(x: scale, y: scale)
            }
        }
        guard leaf.transform != next || lift != typingLift else { return }
        typingLift = lift
        let duration = UIAccessibility.isReduceMotionEnabled ? 0 : duration
        UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState, .allowUserInteraction]) {
            leaf.transform = next
            self.scrolled()
        }
    }

    /// How far a picture the field covers goes up, so that its pin stands in the middle of what is clear or as near as the
    /// picture's ends let it.
    private func pinLift(of pinY: CGFloat, in box: CGRect, from top: CGFloat, to foot: CGFloat) -> CGFloat {
        let ends = (top - box.minY, foot - box.maxY)
        guard ends.1 < 0 else { return 0 }
        let toMiddle = (top + foot) / 2 - pinY
        let kept = min(max(ends.0, ends.1), max(min(ends.0, ends.1), toMiddle))
        let pinTall: CGFloat = 44
        return min(0, max(top + pinTall - pinY, kept))
    }

    /// How far large words go up to stand in the middle of what the field leaves. Words too long for it keep their place.
    private func wordsLift(from top: CGFloat, to foot: CGFloat) -> CGFloat {
        guard let words = pages.parts.words(at: here), let holder = wordHolders[here] else { return 0 }
        var lines = words
        while lines.subviews.count == 1 { lines = lines.subviews[0] }
        let shown = (lines.subviews.isEmpty ? [lines] : lines.subviews).filter { !$0.isHidden && $0.bounds.height > 1 }
        guard let first = shown.first else { return 0 }
        let place = shown.dropFirst().reduce(first.convert(first.bounds, to: holder)) { $0.union($1.convert($1.bounds, to: holder)) }
        return min(0, max(top - place.minY, (top + foot) / 2 - place.midY))
    }
}
