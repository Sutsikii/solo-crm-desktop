import WebKit
import AppKit
class H: NSObject, WKURLSchemeHandler {
  let html: String
  init(_ h: String) { html = h }
  func webView(_ w: WKWebView, start t: WKURLSchemeTask) {
    t.didReceive(HTTPURLResponse(url: t.request.url!, statusCode: 200, httpVersion: "1.1", headerFields: ["Content-Type": "text/html", "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src 'self' blob: data:; object-src 'none'"])!)
    t.didReceive(html.data(using: .utf8)!); t.didFinish()
  }
  func webView(_ w: WKWebView, stop t: WKURLSchemeTask) {}
}
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let c = WKWebViewConfiguration()
c.setURLSchemeHandler(H(try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)), forURLScheme: "tauri")
let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: 500), styleMask: [.titled], backing: .buffered, defer: false)
let v = WKWebView(frame: win.contentView!.bounds, configuration: c)
win.contentView!.addSubview(v); win.makeKeyAndOrderFront(nil)
v.load(URLRequest(url: URL(string: "tauri://localhost/")!))
DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
  v.evaluateJavaScript("JSON.stringify([location.origin,new URL('/x',location.href).origin,navigator.userAgent])") { r, e in print(r ?? e ?? "nil")
    v.takeSnapshot(with: nil) { i, _ in
      let b = NSBitmapImageRep(data: i!.tiffRepresentation!)!
      try! b.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
      var dark = 0
      for x in 0..<b.pixelsWide { for y in 0..<b.pixelsHigh { if b.colorAt(x: x, y: y)!.usingColorSpace(.deviceRGB)!.redComponent < 0.3 { dark += 1 } } }
      print("pixels du texte PDF :", dark, "sur", b.pixelsWide * b.pixelsHigh); exit(0) } }
}
app.run()
