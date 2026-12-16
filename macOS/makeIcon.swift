import Foundation
import CoreGraphics
import ImageIO

// Run with: swift makeIcon.swift /path/to/AppIcon.iconset
guard CommandLine.arguments.count == 2, CommandLine.arguments[1].hasSuffix(".iconset") else {
    fatalError("Usage: swift makeIcon.swift <output.iconset>")
}
let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
let space = CGColorSpace(name: CGColorSpace.sRGB)!

func color(_ hex: Int, _ alpha: CGFloat = 1) -> CGColor {
    let rgb = [16, 8, 0].map { CGFloat((hex >> $0) & 0xff) / 255 }
    return CGColor(colorSpace: space, components: rgb + [alpha])!
}

func gradient(_ colors: [CGColor], stops: [CGFloat]? = nil) -> CGGradient {
    CGGradient(colorsSpace: space, colors: colors as CFArray, locations: stops)!
}

func canvas(_ size: Int) -> CGContext {
    CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
              bytesPerRow: size * 4, space: space,
              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
}

// Coordinates are in a 1024 px artboard. Smoothly taper the corners into straight sides.
func tile() -> CGPath {
    let shape = CGMutablePath()
    shape.move(to: CGPoint(x: 512, y: 100))
    for corner in 0..<4 {
        let turn = CGAffineTransform(translationX: 512, y: 512)
            .rotated(by: CGFloat(corner) * .pi / 2)
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: x - 512, y: y - 512).applying(turn)
        }
        shape.addLine(to: p(632, 100))
        shape.addCurve(to: p(869, 155), control1: p(772, 100), control2: p(826, 112))
        shape.addCurve(to: p(924, 392), control1: p(912, 198), control2: p(924, 252))
    }
    shape.closeSubpath()
    return shape
}

func icon(_ pixels: Int) -> CGImage {
    let size = pixels < 128 ? pixels * 4 : pixels
    let ctx = canvas(size)
    let scale = CGFloat(size) / 1024
    ctx.translateBy(x: 0, y: CGFloat(size))
    ctx.scaleBy(x: scale, y: -scale)
    let base = tile()
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -12 * scale), blur: 25 * scale,
                  color: color(0x0c0810, 0.38))
    ctx.setFillColor(color(0x161618))
    ctx.addPath(base)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.addPath(base)
    ctx.clip()
    ctx.drawLinearGradient(gradient([color(0x383540), color(0x211f27), color(0x131317)]),
                           start: CGPoint(x: 330, y: 100), end: CGPoint(x: 610, y: 924), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    let light = CGPoint(x: 330, y: 280)
    ctx.drawRadialGradient(gradient([color(0xff7f96, 0.13), color(0xff7f96, 0)]),
                           startCenter: light, startRadius: 0, endCenter: light, endRadius: 520, options: [])
    ctx.saveGState()
    ctx.addPath(base)
    ctx.setLineWidth(9)
    ctx.replacePathWithStrokedPath()
    ctx.clip()
    ctx.drawLinearGradient(gradient([color(0xffffff, 0.40), color(0xffe2ef, 0.08), color(0xdad5f6, 0.17)]),
                           start: CGPoint(x: 512, y: 100), end: CGPoint(x: 512, y: 924), options: [])
    ctx.restoreGState()

    // Match the line segments and round ends in public/siren.svg.
    let bars: [(CGFloat, CGFloat, CGFloat, CGFloat)] = [
        (5,23,7,17), (10,30,16,10), (16,35,25,5), (25,30,31,10), (33,23,35,17)
    ]
    let unit: CGFloat = pixels <= 32 ? 18.8 : 17.6
    ctx.translateBy(x: 512 - unit * 20, y: 512 - unit * 20)
    ctx.scaleBy(x: unit, y: unit)
    for (a, b, c, d) in bars {
        ctx.move(to: CGPoint(x: a, y: b))
        ctx.addLine(to: CGPoint(x: c, y: d))
    }
    ctx.setLineCap(.round)
    ctx.setLineWidth(pixels <= 32 ? 4.95 : 4.7)
    ctx.replacePathWithStrokedPath()
    let mark = ctx.path!
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -9 * scale), blur: 16 * scale,
                  color: color(0x120519, 0.55))
    ctx.setFillColor(color(0xff839d))
    ctx.fillPath()
    ctx.restoreGState()
    ctx.addPath(mark)
    ctx.clip()
    ctx.drawLinearGradient(gradient([color(0xffb49d), color(0xff859e), color(0xfa609b)], stops: [0, 0.56, 1]),
                           start: CGPoint(x: 10, y: 4), end: CGPoint(x: 30, y: 36),
                           options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    if pixels >= 128 {
        ctx.setLineWidth(0.32)
        ctx.setStrokeColor(color(0xffedef, 0.40))
        ctx.addPath(mark)
        ctx.strokePath()
    }
    let rendered = ctx.makeImage()!
    guard pixels != size else { return rendered }
    let small = canvas(pixels)
    small.interpolationQuality = .high
    small.draw(rendered, in: CGRect(x: 0, y: 0, width: pixels, height: pixels))
    return small.makeImage()!
}

for points in [16, 32, 128, 256, 512] {
    for density in [1, 2] {
        let suffix = density == 2 ? "@2x" : ""
        let name = "icon_\(points)x\(points)\(suffix).png"
        let target = folder.appendingPathComponent(name)
        let destination = CGImageDestinationCreateWithURL(target as CFURL, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, icon(points * density), nil)
        guard CGImageDestinationFinalize(destination) else { fatalError("Could not write \(name)") }
    }
}
