import AppKit

// Render each size from the same geometry, including the high-DPI variants.
let folder = URL(fileURLWithPath: "icons/R3Code.iconset", isDirectory: true)
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        let factor = CGFloat(pixels) / 1024
        NSGraphicsContext.current!.cgContext.scaleBy(x: factor, y: factor)
        let tile = NSBezierPath(roundedRect: NSRect(x: 68, y: 68, width: 888, height: 888),
                                xRadius: 200, yRadius: 200)
        NSGradient(starting: NSColor(srgbRed: 0.22, green: 0.23, blue: 0.46, alpha: 1),
                   ending: NSColor(srgbRed: 0.05, green: 0.06, blue: 0.15, alpha: 1))!
            .draw(in: tile, angle: -60)
        let r = NSBezierPath()
        r.move(to: CGPoint(x: 231, y: 324))
        r.line(to: CGPoint(x: 231, y: 700))
        r.line(to: CGPoint(x: 370, y: 700))
        r.curve(to: CGPoint(x: 370, y: 486), controlPoint1: CGPoint(x: 520, y: 700),
                controlPoint2: CGPoint(x: 520, y: 486))
        r.line(to: CGPoint(x: 240, y: 486))
        r.move(to: CGPoint(x: 355, y: 486))
        r.line(to: CGPoint(x: 478, y: 324))
        r.lineCapStyle = .round
        r.lineJoinStyle = .round
        r.lineWidth = 82
        NSColor.white.setStroke()
        r.stroke()
        let three = NSBezierPath()
        three.move(to: CGPoint(x: 600, y: 700))
        three.line(to: CGPoint(x: 700, y: 700))
        for y: CGFloat in [700, 512] {
            three.curve(to: CGPoint(x: 700, y: y-188), controlPoint1: CGPoint(x: 841, y: y),
                        controlPoint2: CGPoint(x: 841, y: y-188))
            three.line(to: CGPoint(x: 600, y: y-188))
            three.move(to: CGPoint(x: 700, y: y-188))
        }
        three.lineCapStyle = .round
        three.lineWidth = 82
        NSColor(srgbRed: 0.38, green: 0.91, blue: 0.83, alpha: 1).setStroke()
        three.stroke()
        NSGraphicsContext.restoreGraphicsState()
        let suffix = scale == 2 ? "@2x" : ""
        let data = bitmap.representation(using: .png, properties: [:])!
        try data.write(to: folder.appendingPathComponent("icon_\(size)x\(size)\(suffix).png"))
        if pixels == 512 { try data.write(to: URL(fileURLWithPath: "icons/icon.png")) }
    }
}
