import UIKit

/// The page of a question's points: its parts as Exact makes and changes them.
final class PointsScreen {
    private var pager: PointsPager?
    private let stage = PointsStage()
    private let dock = PointsDock()
    private var caret: NSObjectProtocol?

    init() {
        // A comment opened again goes on from its end.
        caret = NotificationCenter.default.addObserver(forName: UITextView.textDidBeginEditingNotification, object: nil, queue: .main) { [weak stage] note in
            guard let field = note.object as? UITextView, let foot = stage?.card.foot, field.isDescendant(of: foot) else { return }
            field.selectedTextRange = field.textRange(from: field.endOfDocument, to: field.endOfDocument)
        }
    }

    deinit { caret.map(NotificationCenter.default.removeObserver) }

    func changed(_ element: ExactElement, in window: UIWindow?) {
        switch element.hatch {
        case .dock: dock.changed(element.view, isTyping: element.data[.typing] == "true")
        case .stage:
            guard let view = element.view else { return }
            let isLeaving = element.data[.leaving] == "true"
            stage.changed(view, row: element.data[.from] ?? "", label: element.data[.label] ?? "", isLeaving: isLeaving, in: window)
        case .scrim: stage.card.scrim = element.view
        case .card: stage.card.card = element.view
        case .middle: stage.card.middle = element.view
        case .top: stage.card.top = element.view
        case .foot: stage.card.foot = element.view
        case .gone: stage.gone = element
        case .back: stage.back = element
        case .pager: pagerChanged(element)
        default: break
        }
    }

    private func pagerChanged(_ element: ExactElement) {
        guard let scroll = element.scrollView else { return }
        stage.pager = scroll
        if pager?.scroll !== scroll {
            pager?.end()
            pager = PointsPager(scroll)
        }
        guard let pager, let at = Int(element.data[.at] ?? "") else { return }
        stage.at = at
        pager.changed(to: at, count: element.data[.count] ?? "", isByFinger: element.data[.turning] != "true")
    }

    func ended(_ element: ExactElement) {
        switch element.hatch {
        case .pager:
            pager?.end()
            pager = nil
        case .stage: stage.end()
        default: break
        }
    }

    func end() {
        pager?.end()
        stage.end()
    }
}
