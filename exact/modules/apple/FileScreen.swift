import UIKit

/// The screen around Quick Look: its bar, and what covers it until the file shows. Quick Look joins only once it has a
/// file. Without one it makes the zoom a plain fade.
final class FileScreen: UINavigationController {
    private static let fade: TimeInterval = 0.2
    /// A file that comes sooner than this shows no spinner.
    private static let quiet: TimeInterval = 0.3

    /// The parts of the bar that a drag to close has hidden.
    private var hiddenBarParts: [UIView] = []
    private let cover = UIView()
    private let spinner = UIActivityIndicatorView(style: .medium)

    convenience init(title: String, close: UIBarButtonItem) {
        let empty = UIViewController()
        empty.navigationItem.title = title
        empty.navigationItem.leftBarButtonItem = close
        self.init(rootViewController: empty)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        cover.backgroundColor = .systemBackground
        cover.frame = view.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.insertSubview(cover, belowSubview: navigationBar)
        fill(cover, with: spinner)
        spinner.alpha = 0
        spinner.startAnimating()
        DispatchQueue.main.asyncAfter(deadline: .now() + FileScreen.quiet) { [weak self] in
            UIView.animate(withDuration: FileScreen.fade) { self?.spinner.alpha = 1 }
        }
    }

    func uncover(_ viewer: UIViewController) {
        setViewControllers([viewer], animated: false)
        UIView.animate(withDuration: FileScreen.fade) { self.cover.alpha = 0 } completion: { _ in self.cover.removeFromSuperview() }
    }

    func say(_ title: String, _ words: String) {
        spinner.removeFromSuperview()
        var problem = UIContentUnavailableConfiguration.empty()
        problem.text = title
        problem.secondaryText = words
        let label = UIContentUnavailableView(configuration: problem)
        fill(cover, with: label)
        label.alpha = 0
        UIView.animate(withDuration: FileScreen.fade) { label.alpha = 1 }
        UIAccessibility.post(notification: .screenChanged, argument: label)
    }

    private func fill(_ parent: UIView, with child: UIView) {
        child.frame = parent.bounds
        child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        parent.addSubview(child)
    }

    /// A drag to close carries this whole screen, so the bar would move along with the file.
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if isBeingDismissed { hideBar() }
    }

    /// Also called when a drag to close is let go and the file springs back.
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        fade(hiddenBarParts, to: 1)
        hiddenBarParts = []
        if #available(iOS 26.0, *) { showBlurUnderBar(true, in: view) }
    }

    /// Fades the bar's parts and leaves the bar itself opaque. iOS lays out Quick Look again without a bar whose alpha is
    /// 0, and the pages of a PDF, which start below the bar, then jump up.
    private func hideBar() {
        let shown = navigationBar.subviews.filter { $0.alpha > 0 }
        hiddenBarParts += shown
        fade(shown, to: 0)
        if #available(iOS 26.0, *) { showBlurUnderBar(false, in: view) }
    }

    private func fade(_ views: [UIView], to alpha: CGFloat) {
        UIView.animate(withDuration: FileScreen.fade) { views.forEach { $0.alpha = alpha } }
    }

    /// Quick Look's scroll view draws the blur under the bar itself, so the blur stays when the bar fades.
    @available(iOS 26.0, *)
    private func showBlurUnderBar(_ isShown: Bool, in view: UIView) {
        (view as? UIScrollView)?.topEdgeEffect.isHidden = !isShown
        for child in view.subviews { showBlurUnderBar(isShown, in: child) }
    }
}
