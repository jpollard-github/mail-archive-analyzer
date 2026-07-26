#!/usr/bin/swift

import Foundation

private struct Request: Decodable {
    let requestId: String
    let bodyBase64: String
}

private struct Response: Encodable {
    let requestId: String
    let status: String
    let textBase64: String?
    let objectKind: String?
}

private let decoder = JSONDecoder()
private let encoder = JSONEncoder()

private func respond(_ value: Response) {
    guard let encoded = try? encoder.encode(value),
          let line = String(data: encoded, encoding: .utf8) else {
        FileHandle.standardError.write(Data("response-encoding-failed\n".utf8))
        exit(2)
    }
    print(line)
}

while let line = readLine() {
    guard let input = line.data(using: .utf8),
          let request = try? decoder.decode(Request.self, from: input) else {
        respond(Response(
            requestId: "unknown",
            status: "malformed-request",
            textBase64: nil,
            objectKind: nil
        ))
        continue
    }
    guard let archive = Data(base64Encoded: request.bodyBase64) else {
        respond(Response(
            requestId: request.requestId,
            status: "invalid-base64",
            textBase64: nil,
            objectKind: nil
        ))
        continue
    }
    guard let value = NSUnarchiver.unarchiveObject(with: archive) else {
        respond(Response(
            requestId: request.requestId,
            status: "unsupported-archive",
            textBase64: nil,
            objectKind: nil
        ))
        continue
    }
    let text: String?
    let objectKind: String
    if let attributed = value as? NSAttributedString {
        text = attributed.string
        objectKind = "NSAttributedString"
    } else if let string = value as? NSString {
        text = string as String
        objectKind = "NSString"
    } else {
        text = nil
        objectKind = String(describing: type(of: value))
    }
    guard let decoded = text else {
        respond(Response(
            requestId: request.requestId,
            status: "unsupported-root-object",
            textBase64: nil,
            objectKind: objectKind
        ))
        continue
    }
    respond(Response(
        requestId: request.requestId,
        status: "decoded",
        textBase64: Data(decoded.utf8).base64EncodedString(),
        objectKind: objectKind
    ))
}
