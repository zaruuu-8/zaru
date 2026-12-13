import AppKit
import Foundation
import Vision

guard CommandLine.arguments.count == 2 else {
    fputs("Usage: zaru-vision <image-path>\n", stderr)
    exit(2)
}

let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let image = NSImage(contentsOf: url),
      let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Unable to load image.\n", stderr)
    exit(3)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true

do {
    let preferredLanguages = ["ru-RU", "en-US"]
    let supportedLanguages = try request.supportedRecognitionLanguages()
    let selectedLanguages = preferredLanguages.filter(supportedLanguages.contains)
    if !selectedLanguages.isEmpty {
        request.recognitionLanguages = selectedLanguages
    }
    request.automaticallyDetectsLanguage = true
    try VNImageRequestHandler(cgImage: cgImage).perform([request])
    let lines = (request.results ?? []).compactMap { observation in
        observation.topCandidates(1).first?.string
    }
    print(lines.joined(separator: "\n"))
} catch {
    fputs("OCR failed: \(error.localizedDescription)\n", stderr)
    exit(4)
}
