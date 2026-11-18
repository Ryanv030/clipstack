// Test helper for putting known clips on the clipboard without losing what
// was there. Each command returns straight away:
//   osascript -l JavaScript scripts/clip.jxa.js save <dir>      keep a copy of the clipboard on disk
//   osascript -l JavaScript scripts/clip.jxa.js set <scenario>  text [words] | rich | files <paths…> | image <png> | secret
//   osascript -l JavaScript scripts/clip.jxa.js restore <dir>   put the saved copy back
//   osascript -l JavaScript scripts/clip.jxa.js show            list what is on the clipboard now
ObjC.import('AppKit');

function run(argv) {
  var pb = $.NSPasteboard.generalPasteboard;
  var fm = $.NSFileManager.defaultManager;
  var str = function (s) { return $.NSString.alloc.initWithUTF8String(s); };
  var cmd = argv[0];

  if (cmd === 'save') {
    var dir = argv[1];
    fm.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(dir, true, $(), null);
    var manifest = [];
    var items = pb.pasteboardItems;
    for (var i = 0; i < items.count; i++) {
      var it = items.objectAtIndex(i);
      var rec = [];
      for (var j = 0; j < it.types.count; j++) {
        var type = ObjC.unwrap(it.types.objectAtIndex(j));
        var data = it.dataForType(type);
        if (!data || data.isNil()) continue;
        var name = 'item' + i + '-' + j + '.bin';
        data.writeToFileAtomically(dir + '/' + name, true);
        rec.push({ type: type, file: name });
      }
      manifest.push(rec);
    }
    str(JSON.stringify(manifest)).writeToFileAtomicallyEncodingError(dir + '/manifest.json', true, $.NSUTF8StringEncoding, null);
    return 'saved ' + manifest.length + ' item(s): ' + manifest.map(function (r) { return r.map(function (x) { return x.type; }).join(', '); }).join(' | ');
  }

  if (cmd === 'restore') {
    var from = argv[1];
    var text = $.NSString.stringWithContentsOfFileEncodingError(from + '/manifest.json', $.NSUTF8StringEncoding, null);
    var saved = JSON.parse(ObjC.unwrap(text));
    pb.clearContents;
    var restored = saved.map(function (rec) {
      var ni = $.NSPasteboardItem.alloc.init;
      rec.forEach(function (x) { ni.setDataForType($.NSData.dataWithContentsOfFile(from + '/' + x.file), x.type); });
      return ni;
    });
    if (restored.length) pb.writeObjects($(restored));
    return 'restored ' + restored.length + ' item(s)';
  }

  if (cmd === 'set') {
    var scenario = argv[1];
    pb.clearContents;
    if (scenario === 'text') {
      pb.setStringForType(str(argv[2] || 'ClipStack test: plain text'), 'public.utf8-plain-text');
    } else if (scenario === 'rich') {
      pb.setStringForType(str('ClipStack test: bold words'), 'public.utf8-plain-text');
      pb.setStringForType(str('<meta charset="utf-8"><b>ClipStack test:</b> bold words'), 'public.html');
      pb.setStringForType(str('{\\rtf1\\ansi {\\b ClipStack test:} bold words}'), 'public.rtf');
    } else if (scenario === 'files') {
      pb.writeObjects($(argv.slice(2).map(function (p) { return $.NSURL.fileURLWithPath(p); })));
    } else if (scenario === 'image') {
      pb.setDataForType($.NSData.dataWithContentsOfFile(argv[2]), 'public.png');
    } else if (scenario === 'secret') {
      pb.setStringForType(str('ClipStack test: a password that must not be saved'), 'public.utf8-plain-text');
      pb.setStringForType(str(''), 'org.nspasteboard.ConcealedType');
    } else {
      throw new Error('unknown scenario ' + scenario);
    }
    return 'set ' + scenario;
  }

  if (cmd === 'show') return JSON.stringify(ObjC.deepUnwrap(pb.types));
  throw new Error('unknown command ' + cmd);
}
