import AppKit
import WebKit
import UniformTypeIdentifiers

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSWindowDelegate {
    var window: NSWindow!
    var web: WKWebView!
    private var mediaTitle: NSKeyValueObservation?
    private var records: Records!
    private var exiting = false
    private let check = CommandLine.arguments.contains("--self-check")
    private let root = Bundle.main.resourceURL!
    private var directory:URL!

    func applicationDidFinishLaunching(_ notification: Notification) {
        directory = check
            ? FileManager.default.temporaryDirectory.appendingPathComponent("Siren-QA-"+UUID().uuidString)
            : URL.applicationSupportDirectory.appendingPathComponent("Siren Player")
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(Resources(bundle:root,directory:directory),forURLScheme:"siren")
        records = Records(directory:directory)
        records.install(on:config.userContentController)
        if check { SelfCheck.instrument(config.userContentController) }
        web = WKWebView(frame:NSRect(x:0,y:0,width:1200,height:760),configuration:config)
        web.navigationDelegate = self
        web.underPageBackgroundColor = NSColor(white:0.065,alpha:1)
        web.allowsBackForwardNavigationGestures = false
        web.allowsLinkPreview = false
        window = NSWindow(contentRect:web.frame,styleMask:[.titled,.miniaturizable,.closable,.resizable],
                          backing:.buffered,defer:false)
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.title = "Siren Player"
        window.backgroundColor = NSColor(white:0.073,alpha:1)
        window.appearance = NSAppearance(named:.darkAqua)
        window.titlebarAppearsTransparent = true
        window.contentMinSize = NSSize(width:344,height:430)
        window.contentView = web
        window.center()
        if !check {
            window.setFrameAutosaveName("SirenPlayerMainWindow")
            makeMenu()
            showPlayer()
        }
        mediaTitle = web.observe(\.title,options:.new) { [weak self] view, _ in
            Task { @MainActor in
                let text = view.title ?? ""
                self?.window.title = text.hasPrefix("♫") ? text : "Siren Player"
            }
        }
        web.load(URLRequest(url:Resources.home))
        if check {
            Task { @MainActor in
                await SelfCheck.run(web, directory:directory)
            }
        }
    }

    @objc func showPlayer() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps:true)
    }

    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool) -> Bool {
        showPlayer()
        return true
    }

    func windowShouldClose(_ sender:NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    func applicationShouldTerminate(_ sender:NSApplication) -> NSApplication.TerminateReply {
        if exiting || web == nil || check { return .terminateNow }
        exiting = true
        var replied = false
        let finish = {
            if !replied { replied = true; sender.reply(toApplicationShouldTerminate:true) }
        }
        web.evaluateJavaScript("window.sirenStore?.flush?.()") { _,_ in finish() }
        DispatchQueue.main.asyncAfter(deadline:.now()+0.8) { finish() }
        return .terminateLater
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        let control = webView.configuration.userContentController
        control.removeAllUserScripts()
        control.removeScriptMessageHandler(forName:"records")
        records.install(on:control)
        webView.load(URLRequest(url:Resources.home))
    }

    func webView(_ webView:WKWebView, decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        if let url = action.request.url {
            if url.scheme == "siren", url.host=="player", url.path=="/index.html" {
                decisionHandler(.allow)
                return
            }
            if action.navigationType == .linkActivated, url.scheme == "https",
               url.host == "monster-siren.hypergryph.com" {
                NSWorkspace.shared.open(url)
            }
        }
        decisionHandler(.cancel)
    }

    func makeMenu() {
        let bar = NSMenu()
        NSApp.mainMenu = bar
        func group(_ title:String) -> NSMenu {
            let menu = NSMenu(title:title)
            bar.addItem(withTitle:title,action:nil,keyEquivalent:"").submenu = menu
            return menu
        }
        let app = group("Siren Player")
        app.addItem(withTitle:"关于 Siren Player",action:#selector(NSApplication.orderFrontStandardAboutPanel(_:)),keyEquivalent:"")
        app.addItem(.separator())
        app.addItem(withTitle:"隐藏 Siren Player",action:#selector(NSApplication.hide(_:)),keyEquivalent:"h")
        app.addItem(withTitle:"退出 Siren Player",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let file = group("文件")
        file.addItem(withTitle:"导入网页版数据…",action:#selector(importFile),keyEquivalent:"o").target = self
        file.addItem(.separator())
        file.addItem(withTitle:"关闭窗口",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        let edit = group("编辑")
        for (name,selector,key) in [("撤销","undo:","z"),("重做","redo:","Z"),("剪切","cut:","x"),
                                    ("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {
            edit.addItem(withTitle:name,action:Selector(selector),keyEquivalent:key)
        }
        let playback = group("播放")
        for (name,command,key) in [("播放或暂停","toggle","p"),("上一首","prev","["),("下一首","next","]"),
                                   ("播放队列","queue","j"),("歌词","lyrics","l"),("快捷键","shortcuts","/")] {
            let item = playback.addItem(withTitle:name,action:#selector(control(_:)),keyEquivalent:key)
            item.target = self
            item.representedObject = command
        }
        let windows = group("窗口")
        NSApp.windowsMenu = windows
        windows.addItem(withTitle:"显示播放器",action:#selector(showPlayer),keyEquivalent:"1").target = self
        windows.addItem(withTitle:"最小化",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        windows.addItem(withTitle:"缩放",action:#selector(NSWindow.performZoom(_:)),keyEquivalent:"")
    }

    @objc private func control(_ sender:NSMenuItem) {
        guard let command = sender.representedObject as? String else { return }
        if ["queue","lyrics","shortcuts"].contains(command) { showPlayer() }
        let selector = command=="lyrics" ? ".lyric" : "[data-action=\"\(command)\"]"
        web.evaluateJavaScript("if (!document.querySelector('dialog[open]')) document.querySelector('\(selector)')?.click()")
    }

    @objc private func importFile() {
        showPlayer()
        let open = NSOpenPanel()
        open.allowedContentTypes = [.json]
        open.message = "选择从 Siren Player 网页版导出的 JSON 文件。收藏、最近播放和歌单将合并，已有的播放进度会保留。"
        open.prompt = "导入"
        open.beginSheetModal(for:window) { [weak self] result in
            guard let self, result == .OK, let url = open.url else { return }
            do {
                let size = try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
                guard size > 0 && size <= 8_388_608 else { throw CocoaError(.fileReadCorruptFile) }
                let backup = try Backup.parse(Data(contentsOf:url))
                self.web.callAsyncJavaScript("window.sirenStore.onImport(backup)",arguments:["backup":backup],in:nil,in:.page) { result in
                    if case .failure = result { self.importError() }
                }
            } catch { self.importError() }
        }
    }
    private func importError() {
        let alert = NSAlert()
        alert.messageText = "无法导入播放器数据"
        alert.informativeText = "请等待曲库载入完成，并选择网页版导出的有效 JSON 文件。"
        alert.beginSheetModal(for:window)
    }
}

MainActor.assumeIsolated {
    let application = NSApplication.shared
    let delegate = AppDelegate()
    application.delegate = delegate
    application.setActivationPolicy(CommandLine.arguments.contains("--self-check") ? .accessory : .regular)
    withExtendedLifetime(delegate) { application.run() }
}
