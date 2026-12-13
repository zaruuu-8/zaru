// Zaru media helper (AVFoundation + AppKit, no ffmpeg needed).
//   zaru-media frames <video> <outdir> <count>          evenly spaced JPEG frames
//   zaru-media sheet <out.jpg> <columns> <width> <img…>  one contact sheet image
//   zaru-media info <video>                              duration and size as JSON
import AVFoundation
import AppKit

func fail(_ message: String) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(1)
}

func jpeg(_ image: CGImage, _ path: String) {
  let rep = NSBitmapImageRep(cgImage: image)
  guard let data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.72]) else {
    fail("cannot encode \(path)")
  }
  do { try data.write(to: URL(fileURLWithPath: path)) } catch { fail("cannot write \(path)") }
}

let args = CommandLine.arguments
guard args.count >= 3 else { fail("usage: zaru-media frames|sheet|info …") }

switch args[1] {
case "info":
  let asset = AVURLAsset(url: URL(fileURLWithPath: args[2]))
  let duration = CMTimeGetSeconds(asset.duration)
  let size = asset.tracks(withMediaType: .video).first.map {
    $0.naturalSize.applying($0.preferredTransform)
  } ?? .zero
  print("{\"duration\": \(duration), \"width\": \(abs(Int(size.width))), \"height\": \(abs(Int(size.height)))}")

case "frames":
  guard args.count >= 5, let count = Int(args[4]), count > 0 else { fail("usage: frames <video> <outdir> <count>") }
  let asset = AVURLAsset(url: URL(fileURLWithPath: args[2]))
  let duration = CMTimeGetSeconds(asset.duration)
  guard duration > 0 else { fail("video has no duration") }
  let generator = AVAssetImageGenerator(asset: asset)
  generator.appliesPreferredTrackTransform = true
  generator.maximumSize = CGSize(width: 720, height: 720)
  generator.requestedTimeToleranceBefore = CMTime(seconds: 0.2, preferredTimescale: 600)
  generator.requestedTimeToleranceAfter = CMTime(seconds: 0.2, preferredTimescale: 600)
  for index in 0..<count {
    // Sample the middle of each slice so the first and last frames are not black fades.
    let t = duration * (Double(index) + 0.5) / Double(count)
    if let image = try? generator.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) {
      jpeg(image, String(format: "%@/frame_%02d_%05.1fs.jpg", args[3], index + 1, t))
    }
  }

case "sheet":
  guard args.count >= 6, let columns = Int(args[3]), let width = Double(args[4]) else {
    fail("usage: sheet <out> <columns> <width> <images…>")
  }
  let files = Array(args.dropFirst(5))
  let images = files.compactMap { NSImage(contentsOfFile: $0) }
  guard let first = images.first else { fail("no images") }
  let thumbW = CGFloat(width)
  let thumbH = thumbW * first.size.height / max(first.size.width, 1)
  let labelH: CGFloat = 20
  let rows = Int(ceil(Double(images.count) / Double(columns)))
  let size = NSSize(width: thumbW * CGFloat(columns), height: (thumbH + labelH) * CGFloat(rows))
  let canvas = NSImage(size: size)
  canvas.lockFocus()
  NSColor.black.setFill()
  NSRect(origin: .zero, size: size).fill()
  for (index, image) in images.enumerated() {
    let x = CGFloat(index % columns) * thumbW
    let y = size.height - CGFloat(index / columns + 1) * (thumbH + labelH)
    image.draw(in: NSRect(x: x, y: y, width: thumbW, height: thumbH))
    let label = (files[index] as NSString).lastPathComponent as NSString
    label.draw(at: NSPoint(x: x + 4, y: y + thumbH + 3),
               withAttributes: [.foregroundColor: NSColor.yellow, .font: NSFont.systemFont(ofSize: 13)])
  }
  canvas.unlockFocus()
  guard let tiff = canvas.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
        let data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8]) else {
    fail("cannot encode sheet")
  }
  do { try data.write(to: URL(fileURLWithPath: args[2])) } catch { fail("cannot write sheet") }

default:
  fail("unknown command \(args[1])")
}
