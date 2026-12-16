import Foundation

/// Resolves only the player's fixed metadata routes. Audio is streamed by WebKit
/// directly from the signed CDN URL and never goes through this adapter.
actor OfficialAPI {
    private static let root = "https://monster-siren.hypergryph.com/api"
    private let session: URLSession
    private let snapshot: URL
    private let seed: URL
    private var library: Library?
    private var validUntil = Date.distantPast
    private var refreshing: Task<Library, Error>?
    private var lyrics: [String: Data] = [:]

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest,
                        completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    init(cacheDirectory: URL, seed: URL) {
        snapshot = cacheDirectory.appendingPathComponent("library.json")
        self.seed = seed
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 9
        config.timeoutIntervalForResource = 12
        session = URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }

    deinit { session.invalidateAndCancel() }

    private enum Failure: Error { case missing, invalid }
    private struct Envelope<Value: Decodable>: Decodable {
        let code: Int
        let data: Value?
    }
    private struct Song: Codable {
        let cid, name, albumCid: String
        let artists: [String]?
    }
    private struct Album: Codable {
        let cid, name: String
        let coverUrl: String?
        let artistes: [String]?
    }
    private struct SongIndex: Decodable { let list: [Song] }
    private struct Library: Codable {
        let songs: [Song]
        let albums: [Album]
        let updatedAt: String
        var stale: Bool?

        var isValid: Bool {
            !songs.isEmpty && !albums.isEmpty && !updatedAt.isEmpty &&
                songs.allSatisfy { validID($0.cid) && validID($0.albumCid) } &&
                albums.allSatisfy { validID($0.cid) }
        }
    }

    private static func validID(_ id: String) -> Bool {
        (1...16).contains(id.utf8.count) && id.utf8.allSatisfy { (48...57).contains($0) }
    }

    private func download(_ url: URL) async throws -> Data {
        let (body, response) = try await session.data(from: url)
        guard let http = response as? HTTPURLResponse else { throw Failure.invalid }
        if http.statusCode == 404 { throw Failure.missing }
        guard (200...299).contains(http.statusCode) else { throw Failure.invalid }
        return body
    }

    private func index<T: Decodable>(_ path: String, as: T.Type) async throws -> T {
        let body = try await download(URL(string: Self.root + path)!)
        let result = try JSONDecoder().decode(Envelope<T>.self, from: body)
        guard result.code == 0, let value = result.data else { throw Failure.missing }
        return value
    }

    private func refreshLibrary() async throws -> Library {
        async let songs = index("/songs", as: SongIndex.self)
        async let albums = index("/albums", as: [Album].self)
        let value = try await Library(songs: songs.list, albums: albums,
                                      updatedAt: Date().ISO8601Format(), stale: false)
        guard value.isValid else { throw Failure.invalid }
        // The Codable structs omit URLs returned with individual song details.
        if let data = try? JSONEncoder().encode(value) {
            try? FileManager.default.createDirectory(at: snapshot.deletingLastPathComponent(),
                                                     withIntermediateDirectories: true)
            try? data.write(to: snapshot, options: .atomic)
        }
        library = value
        validUntil = Date().addingTimeInterval(15 * 60)
        return value
    }

    private func getLibrary(refresh: Bool) async throws -> Library {
        if let refreshing { return try await refreshing.value }
        if !refresh, let library, Date() < validUntil { return library }
        let task = Task<Library, Error> {
            do { return try await self.refreshLibrary() }
            catch {
                validUntil = .distantPast
                if library == nil {
                    for url in [snapshot, seed] {
                        if let bytes = try? Data(contentsOf: url),
                           let saved = try? JSONDecoder().decode(Library.self, from: bytes), saved.isValid {
                            library = saved
                            break
                        }
                    }
                }
                guard var fallback = library else { throw error }
                fallback.stale = true
                return fallback
            }
        }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    private func detail(_ path: String) async throws -> [String: Any] {
        let body = try await download(URL(string: Self.root + path)!)
        guard let result = try JSONSerialization.jsonObject(with: body) as? [String: Any],
              result["code"] as? Int == 0, let value = result["data"] as? [String: Any]
        else { throw Failure.missing }
        return value
    }

    private func lyric(_ id: String) async throws -> Data {
        if let saved = lyrics[id] { return saved }
        let info = try await detail("/song/" + id)
        guard let link = info["lyricUrl"] as? String, !link.isEmpty else { throw Failure.missing }
        guard let url = URL(string: link), url.scheme == "https",
              url.host?.lowercased().hasSuffix(".hycdn.cn") == true,
              url.user == nil, url.password == nil, url.port == nil,
              url.pathExtension.lowercased() == "lrc"
        else { throw Failure.invalid }
        let data = try await download(url)
        guard let text = String(data: data, encoding: .utf8),
              !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw Failure.missing }
        if lyrics.count >= 100, let key = lyrics.keys.first { lyrics.removeValue(forKey: key) }
        lyrics[id] = data
        return data
    }

    func response(for url: URL) async -> (status: Int, mime: String, data: Data) {
        let mime = "application/json"
        func errorBody(_ code: Int, _ message: String) -> (Int, String, Data) {
            (code, mime, (try? JSONEncoder().encode(["error": message])) ?? Data())
        }
        do {
            let path = url.path(percentEncoded: true)
            if path == "/api/library" {
                let refresh = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                    .queryItems?.contains { $0.name == "refresh" && $0.value == "1" } ?? false
                let result = try await getLibrary(refresh: refresh)
                return (200, mime, try JSONEncoder().encode(result))
            }
            let parts = path.components(separatedBy: "/")
            guard parts.count == 4, parts[0].isEmpty, parts[1] == "api", Self.validID(parts[3])
            else { throw Failure.missing }
            let id = parts[3]
            let info: [String: Any]
            switch parts[2] {
            case "song": info = try await detail("/song/" + id)
            case "album": info = try await detail("/album/" + id + "/detail")
            case "lyrics": return (200, "text/plain", try await lyric(id))
            default: throw Failure.missing
            }
            return (200, mime, try JSONSerialization.data(withJSONObject: info))
        } catch Failure.missing {
            return errorBody(404, "官网暂无此内容")
        } catch URLError.timedOut {
            return errorBody(504, "官网响应超时，请重试")
        } catch {
            return errorBody(502, "与官网连接失败，请稍后重试")
        }
    }
}
