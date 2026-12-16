import AppKit
import WebKit

// Opt-in, silent integration check. Run against the bundled build with a temporary profile.
@MainActor enum SelfCheck {
    static func instrument(_ controller:WKUserContentController) {
        let js = """
          window.diagnostics = []
          window.addEventListener('error', e=>window.diagnostics.push(e.message || e.target.tagName))
          window.addEventListener('unhandledrejection', e=>window.diagnostics.push(String(e.reason)))
          window.addEventListener('DOMContentLoaded',()=>document.querySelector('audio').muted=true)
        """
        controller.addUserScript(WKUserScript(source:js,injectionTime:.atDocumentStart,forMainFrameOnly:true))
    }

    static func run(_ view:WKWebView,directory:URL) async {
        func script(_ text:String) async throws -> String {
            let answer = try await view.evaluateJavaScript(text)
            return answer as? String ?? String(describing:answer)
        }
        func require(_ condition:String,_ name:String) async throws {
            for _ in 0..<80 {
                if (try? await script("String(!!(\(condition)))")) == "true" { print("OK \(name)"); return }
                try await Task.sleep(nanoseconds:200_000_000)
            }
            throw NSError(domain:"SirenPlayer",code:1,userInfo:[NSLocalizedDescriptionKey:name])
        }
        func importFixture(_ backup:[String:Any]) async throws {
            try await withCheckedThrowingContinuation { (continuation:CheckedContinuation<Void, Error>) in
                view.callAsyncJavaScript("window.sirenStore.onImport(backup)",arguments:["backup":backup],in:nil,in:.page) { result in
                    continuation.resume(with:result.map { _ in () })
                }
            }
        }
        var status:Int32 = 0
        do {
            try await require("document.querySelector('.hero')","加载首页")
            print(try await script("document.querySelector('#counts').textContent"))
            // Fixture created with the export page in a fresh Chromium profile.
            let fixture = ##"{"format":"siren-player","version":1,"likes":["306816"],"recent":["306816"],"lists":[{"id":"37a02e0d-bb96-4772-b180-9f770ebb9526","name":"测试用歌单","ids":["048708"]}],"player":{"id":"306816","queue":["048708","306816","880333"],"original":null,"repeat":0,"volume":0.7,"muted":false,"position":0.237919}}"##
            let backup = try Backup.parse(Data(fixture.utf8))
            try await importFixture(backup)
            try await require("sirenStore.get('likes')[0]==='306816' && document.querySelector('#qcount').textContent==='3' && document.querySelector('#playlists').textContent.includes('测试用歌单')","恢复网页版收藏、歌单和队列")

            _ = try await script("""
              window.testAudio=document.querySelector('audio')
              testAudio.muted=true
              window.queryTitle=(q)=>{let input=document.querySelector('#search'); input.value=q;input.dispatchEvent(new Event('input'))}
              queryTitle('Misty Memory')
              """)
            try await require("[...document.querySelectorAll('.song-link')].map(b=>b.dataset.id).join(',')==='048708,306816,880333'","三个版本")
            _ = try await script("document.querySelectorAll('.song-link')[1].click()")
            try await require("testAudio.muted && testAudio.currentTime>0.2 && !testAudio.paused && testAudio.duration>240 && document.querySelector('#format').textContent==='WAV'","Night WAV 播放")
            _ = try await script("testAudio.currentTime=65;document.querySelector('.lyric').click()")
            try await require("testAudio.currentTime>65.2 && document.querySelector('#lines button')","进度与歌词")
            _ = try await script("queryTitle('Synthetech'); document.querySelector('.song-link').click()")
            try await require("testAudio.muted && testAudio.currentTime>0.2 && !testAudio.paused && document.querySelector('#format').textContent==='MP3'","Synthetech MP3 播放")
            _ = try await script("testAudio.pause();testAudio.currentTime=32;document.querySelector('#favorite').click();sirenStore.flush()")
            try await Task.sleep(nanoseconds:400_000_000)
            let saved = try Data(contentsOf:directory.appendingPathComponent("records.json"))
            let data = try JSONSerialization.jsonObject(with:saved) as? [String:Any]
            guard (data?["likes"] as? [String])?.contains("880375") == true else { throw CocoaError(.fileReadCorruptFile) }
            print("OK 本地记录")
            // Read a new Records instance from disk and start with a blank WebKit document.
            let controller = view.configuration.userContentController
            controller.removeAllUserScripts()
            controller.removeScriptMessageHandler(forName:"records")
            Records(directory:directory).install(on:controller)
            instrument(controller)
            view.load(URLRequest(url:Resources.home))
            try await require("document.querySelector('.hero') && document.querySelector('#songtitle').dataset.cid==='880375' && document.querySelector('audio').paused && document.querySelector('#elapsed').textContent==='0:32' && sirenStore.get('likes').length===2 && sirenStore.get('lists')[0].ids[0]==='048708'","重新载入后保留两首收藏、播放位置和原歌单")
            try await importFixture(backup)
            try await require("sirenStore.get('likes').length===2 && sirenStore.get('lists').length===1 && sirenStore.get('player').id==='880375'","重复导入去重且保留应用里的播放记录")

        } catch {
            status = 1
            print("失败",error.localizedDescription)
            print((try? await script("""
              JSON.stringify([window.diagnostics,document.title,document.body.innerText.slice(-180),window.testAudio?.error?.message])
              """)) ?? "界面未加载")
        }
        try? FileManager.default.removeItem(at:directory)
        exit(status)
    }
}
