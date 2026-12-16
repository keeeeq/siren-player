import AppKit
import WebKit

/// Install the exact same UI as the web player, served inside the app. No HTTP listener.
@MainActor final class Resources: NSObject, WKURLSchemeHandler {
    static let home = URL(string:"siren://player/index.html")!
    private let root: URL
    private let api: OfficialAPI
    private var pending: [ObjectIdentifier:Task<Void,Never>] = [:]
    private let files = [
        "/index.html":"text/html", "/style.css":"text/css", "/siren.svg":"image/svg+xml",
        "/app.mjs":"text/javascript", "/catalog.mjs":"text/javascript",
        "/icons.mjs":"text/javascript", "/player.mjs":"text/javascript"
    ]
    init(bundle: URL, directory: URL) {
        root = bundle.appendingPathComponent("web")
        api = OfficialAPI(cacheDirectory:directory, seed:bundle.appendingPathComponent("library.json"))
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "player", url.scheme == "siren",
              task.request.httpMethod == "GET" else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        let id = ObjectIdentifier(task)
        if let mime = files[url.path],
           let data = try? Data(contentsOf:root.appendingPathComponent(url.lastPathComponent)) {
            reply(task,url,200,mime,data)
        } else if url.path.hasPrefix("/api/") {
            pending[id] = Task { [weak self, api] in
                let result = await api.response(for:url)
                guard let self, !Task.isCancelled, self.pending.removeValue(forKey:id) != nil else { return }
                self.reply(task,url,result.status,result.mime,result.data)
            }
        } else {
            reply(task,url,404,"text/plain",Data())
        }
    }

    private func reply(_ task:WKURLSchemeTask,_ url:URL,_ status:Int,_ mime:String,_ body:Data) {
        var headers = ["Content-Type":mime+"; charset=utf-8","Cache-Control":"no-store",
                       "Content-Length":String(body.count),"Referrer-Policy":"no-referrer"]
        if mime == "text/html" {
            headers["Content-Security-Policy"] = "default-src 'none'; script-src siren:; style-src siren: 'unsafe-inline'; connect-src siren: https://*.hycdn.cn; media-src https://*.hycdn.cn; img-src siren: https://*.hycdn.cn; base-uri 'none'; frame-src 'none'"
        }
        guard let response = HTTPURLResponse(url:url,statusCode:status,httpVersion:"HTTP/1.1",headerFields:headers)
        else { task.didFailWithError(URLError(.badServerResponse)); return }
        task.didReceive(response)
        if !body.isEmpty { task.didReceive(body) }
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        pending.removeValue(forKey:ObjectIdentifier(task))?.cancel()
    }
}

/// WKWebView's custom-scheme storage is not shared with the browser. Save only
/// the four player records in Application Support, never an audio URL.
@MainActor final class Records: NSObject, WKScriptMessageHandler {
    private let url: URL
    private let keys:Set<String> = ["lists","player","recent","likes"]
    private var data: [String:Any] = [:]

    init(directory:URL) {
        url = directory.appendingPathComponent("records.json")
        super.init()
        if let bytes = try? Data(contentsOf:url),
           let records = try? JSONSerialization.jsonObject(with:bytes) as? [String:Any] {
            data = records.filter { keys.contains($0.key) }
        }
    }

    func install(on controller:WKUserContentController) {
        controller.add(self,name:"records")
        let json = (try? JSONSerialization.data(withJSONObject:data)) ?? Data("{}".utf8)
        let code = """
        (() => {
          const values = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('\(json.base64EncodedString())'),x=>x.charCodeAt(0))))
          window.sirenStore = {
            get: key => values[key],
            set(key,value) {
              values[key] = value
              window.webkit.messageHandlers.records.postMessage({key,value})
            }
          }
        })()
        """
        controller.addUserScript(WKUserScript(source:code,injectionTime:.atDocumentStart,forMainFrameOnly:true))
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.host == "player",
              message.frameInfo.request.url?.scheme == "siren",
              let obj = message.body as? [String:Any], let key = obj["key"] as? String,
              keys.contains(key), let value = obj["value"] else { return }
        data[key] = value
        do {
            let json = try JSONSerialization.data(withJSONObject:data)
            try FileManager.default.createDirectory(at:url.deletingLastPathComponent(),withIntermediateDirectories:true)
            try json.write(to:url,options:.atomic)
        } catch {
            message.webView?.evaluateJavaScript("""
              const n = document.querySelector('#toast')
              n.textContent='未能保存本地记录，请检查可用空间和目录权限'
              n.hidden=false
              """)
        }
    }
}

struct Backup: Codable {
    struct Playlist: Codable {
        let id,name:String
        let ids:[String]
    }
    struct State: Codable {
        let id:String?
        let queue,original:[String]?
        let position,volume:Double?
        let muted:Bool?
        let repeatMode:Int?
        enum CodingKeys:String, CodingKey {
            case id,queue,original,position,volume,muted
            case repeatMode = "repeat"
        }
    }
    let format:String
    let version:Int
    let likes,recent:[String]
    let lists:[Playlist]
    let player:State?

    static func parse(_ source:Data) throws -> [String:Any] {
        let backup = try JSONDecoder().decode(Backup.self,from:source)
        let valid: (String)->Bool = { id in
            (1...16).contains(id.utf8.count) && id.utf8.allSatisfy { (48...57).contains($0) }
        }
        guard backup.format=="siren-player", backup.version==1,
              backup.likes.allSatisfy(valid), backup.recent.allSatisfy(valid),
              backup.lists.allSatisfy({ !$0.name.isEmpty && $0.name.count <= 42 &&
                  $0.id.range(of:"^[a-zA-Z0-9_-]{1,80}$",options:.regularExpression) != nil && $0.ids.allSatisfy(valid) }),
              backup.player?.queue?.allSatisfy(valid) != false,
              backup.player?.original?.allSatisfy(valid) != false,
              let object = try JSONSerialization.jsonObject(with:JSONEncoder().encode(backup)) as? [String:Any]
        else { throw CocoaError(.fileReadCorruptFile) }
        return object
    }
}
