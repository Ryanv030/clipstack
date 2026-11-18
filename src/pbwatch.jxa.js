// Run by /usr/bin/osascript -l JavaScript. Watches the clipboard's change
// counter and prints one JSON line per change: the counter, the data types on
// the clipboard and the app in front at that moment. It never reads the
// clipboard's contents; the main process does that.

ObjC.import('AppKit');

function run() {
  var pb = $.NSPasteboard.generalPasteboard;
  var out = $.NSFileHandle.fileHandleWithStandardOutput;
  var ws = $.NSWorkspace.sharedWorkspace;
  var getppid = null;
  try {
    ObjC.bindFunction('getppid', ['int', []]);
    getppid = $.getppid;
  } catch (e) {}
  var parent = getppid ? getppid() : 0;
  var last = null;

  while (true) {
    var c = Number(pb.changeCount);
    if (c !== last) {
      var o = { c: c, first: last === null, types: [] };
      last = c;
      try {
        o.types = ObjC.deepUnwrap(pb.types) || [];
      } catch (e) {}
      try {
        var a = ws.frontmostApplication;
        o.app = ObjC.unwrap(a.localizedName);
        o.bid = ObjC.unwrap(a.bundleIdentifier);
      } catch (e) {}
      var line = $.NSString.alloc.initWithUTF8String(JSON.stringify(o) + '\n');
      out.writeData(line.dataUsingEncoding($.NSUTF8StringEncoding));
    }
    // Stop when the app that started this helper is gone.
    if (getppid && getppid() !== parent) return;
    // Sleeping inside the run loop keeps frontmostApplication up to date.
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.25));
  }
}
