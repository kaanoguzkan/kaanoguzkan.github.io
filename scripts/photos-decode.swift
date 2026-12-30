// Used by scripts/photos.mjs: photos-decode.swift <input> (<longest side or "full"> <output.png>)...
// Decodes any format macOS can read (JPEG, HEIC, camera RAW), applies the rotation flag
// (which `sips` ignores), keeps wide-gamut colors (as Display P3, otherwise sRGB) and
// writes PNGs that contain the color profile but no other metadata.
// Prints "width height" of the original (after rotation), then of each output.
import Foundation
import ImageIO

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count >= 4, args.count % 2 == 0 else { fail("wrong number of arguments") }
guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil) else {
    fail("cannot open the file")
}
guard let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int,
      let height = info[kCGImagePropertyPixelHeight] as? Int
else { fail("cannot decode the image") }
let sideways = (info[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
print(sideways ? "\(height) \(width)" : "\(width) \(height)")

for i in stride(from: 2, to: args.count, by: 2) {
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: Int(args[i]) ?? max(width, height),
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
        fail("cannot decode the image")
    }
    let space = image.colorSpace?.isWideGamutRGB == true ? CGColorSpace.displayP3 : CGColorSpace.sRGB
    let box = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    guard let context = CGContext(
        data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: space)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ) else { fail("cannot create the output image") }
    context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    context.fill(box)
    context.interpolationQuality = .high
    context.draw(image, in: box)

    guard let result = context.makeImage(),
          let output = CGImageDestinationCreateWithURL(
              URL(fileURLWithPath: args[i + 1]) as CFURL, "public.png" as CFString, 1, nil)
    else { fail("cannot write the output image") }
    CGImageDestinationAddImage(output, result, nil)
    guard CGImageDestinationFinalize(output) else { fail("cannot write the output image") }
    print("\(image.width) \(image.height)")
}
