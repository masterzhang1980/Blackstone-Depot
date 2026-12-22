import SwiftUI
import WebKit
import UniformTypeIdentifiers

let boards = ["collection", "news", "originals", "events", "listening"]
let labels = ["collection":"唱片收藏分享", "news":"黑石新闻", "originals":"原创发布", "events":"演出信息", "listening":"听歌交流"]
let names = ["collection":"黑胶管理员", "news":"黑石快讯", "originals":"原创放映室", "events":"现场手记", "listening":"夜班听众"]
let signature = "电台老友｜黑石电台原创专栏"
let fm = FileManager.default
let folder = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("论坛内容/编辑助手/待审稿",isDirectory:true)
let green = Color(red:0.11, green:0.32, blue:0.27)
struct Draft: Codable, Identifiable {
    var id = UUID().uuidString.lowercased(), title = "", board = "collection", byline = "collection", text = ""
    var images:[String] = []
    var reference:Bool? = nil, credit:String? = nil, rights:Bool? = nil, original:Bool? = nil
    var when:String? = nil, venue:String? = nil, lineup:String? = nil, ticket:String? = nil, status:String? = nil
    var body:String { text.trimmingCharacters(in:.whitespacesAndNewlines) + (images.isEmpty || (credit ?? "").isEmpty ? "" : "\n\n"+(credit ?? "")) + "\n\n"+signature }
    var locked:Bool { status != nil }
    var state:String { status == "published" ? "已发布" : status == "pending" ? "后台审核中" : "待审稿" }
    var issue:String? {
        if locked { return "已提交。请到网站后台管理已提交的稿件。" }
        if title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty { return "请填写标题和正文。" }
        if title.utf16.count > 60 || body.utf16.count > 3000 { return "标题限 60 字，正文含署名及图片来源限 3000 字。" }
        if board == "events" && ((when ?? "").isEmpty || (venue ?? "").isEmpty || (lineup ?? "").isEmpty) { return "请补充演出时间、场地和阵容。" }
        if !images.isEmpty && rights != true { return "配图尚未确认授权。可以换图，或选「仅发文字」。" }
        return nil
    }
    var payload:[String:Any] {
        var data:[String:Any] = ["entity":"content","action":"create-column","id":id,"byline":byline,"board":board,"title":title,"text":body,"images":images,"imageRights":rights == true,"confirmed":true,"original":board == "originals" && original == true]
        if board == "events" { data["event"] = ["when":(when ?? "").replacingOccurrences(of:" ",with:"T"),"venue":venue ?? "","lineup":lineup ?? "","ticket":ticket ?? ""] }
        return data
    }
}
func picture(_ src:String)->NSImage? {
    guard let suffix=src.split(separator:",").last,let data=Data(base64Encoded:String(suffix)) else {return nil};return NSImage(data:data)
}
func resize(_ url:URL)->String? {
    guard let data=try? Data(contentsOf:url),data.count<=2*1024*1024,let image=NSImage(data:data),image.size.width>0,image.size.height>0 else {return nil}
    for edge in [1600,1200,900,640] {
        let ratio=min(CGFloat(edge)/max(image.size.width,image.size.height),1)
        let size=NSSize(width:max(1,round(image.size.width*ratio)),height:max(1,round(image.size.height*ratio)))
        guard let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:Int(size.width),pixelsHigh:Int(size.height),bitsPerSample:8,samplesPerPixel:3,hasAlpha:false,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0),let context=NSGraphicsContext(bitmapImageRep:rep) else {continue}
        NSGraphicsContext.saveGraphicsState();NSGraphicsContext.current=context
        let rect=NSRect(origin:.zero,size:size);NSColor.white.setFill();rect.fill();image.draw(in:rect);NSGraphicsContext.restoreGraphicsState()
        if let bytes=rep.representation(using:.jpeg,properties:[.compressionFactor:0.78]),bytes.count<=239970 {return "data:image/jpeg;base64,"+bytes.base64EncodedString()}
    };return nil
}
class Desk:ObservableObject {
    @Published var items:[Draft]=[]
    @Published var selected=""
    @Published var message=""
    @Published var editing=false
    @Published var auth=false
    @Published var confirm=false
    var active:Int? {items.firstIndex{$0.id==selected}}
    init(){load()}
    func load(){
        do {
            try fm.createDirectory(at:folder,withIntermediateDirectories:true)
            var rows=[Draft](),bad=0
            for file in try fm.contentsOfDirectory(at:folder,includingPropertiesForKeys:nil).filter({$0.pathExtension=="json"}).sorted(by:{$0.path<$1.path}) {
                guard let data=try? Data(contentsOf:file),let d=try? JSONDecoder().decode(Draft.self,from:data),UUID(uuidString:d.id) != nil,file.lastPathComponent==d.id+".json",boards.contains(d.board),boards.contains(d.byline),d.images.count<=6,d.images.allSatisfy({$0.count<=320000 && picture($0) != nil}) else {bad+=1;continue};rows.append(d)
            }
            items=rows.filter{!$0.locked}+rows.filter{$0.locked};if active==nil {selected=items.first?.id ?? ""};message=bad>0 ? "有 \(bad) 个稿件文件无法读取，已保留原件。" : ""
        } catch {message=error.localizedDescription}
    }
    func save(_ d:Draft)->Bool {
        do {try JSONEncoder().encode(d).write(to:folder.appendingPathComponent(d.id+".json"),options:.atomic);message="";return true}
        catch {message="未能保存："+error.localizedDescription;return false}
    }
    func fresh(){let d=Draft();if save(d){items.insert(d,at:0);selected=d.id;editing=true}}
    func choose(_ i:Int){
        let p=NSOpenPanel();p.allowedContentTypes=[.jpeg,.png,.webP];p.allowsMultipleSelection=true
        guard p.runModal() == .OK else {return}
        guard p.urls.count<=6 else {message="每篇最多选 6 张图片。";return}
        let imgs=p.urls.compactMap(resize)
        guard imgs.count==p.urls.count else {message="请选择有效的图片，每张不超过 2 MB。";return}
        var d=items[i];d.images=imgs;d.reference=false;d.rights=false;d.credit=nil;items[i]=d;_=save(d)
    }
}
struct AdminLogin:NSViewRepresentable {
    let draft:Draft
    let finish:(String,String)->Void
    func makeCoordinator()->Bridge {Bridge(self)}
    func makeNSView(context:Context)->WKWebView {
        let w=WKWebView();w.navigationDelegate=context.coordinator
        w.load(URLRequest(url:URL(string:"https://blkstone.net/admin/")!));return w
    }
    func updateNSView(_ view:WKWebView,context:Context){}
    class Bridge:NSObject,WKNavigationDelegate {
        let host:AdminLogin;var started=false
        init(_ owner:AdminLogin){host=owner}
        func webView(_ view:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
            guard let u=action.request.url,u.scheme=="https",u.host=="blkstone.net",u.port==nil,u.path.hasPrefix("/admin") else {decisionHandler(.cancel);return};decisionHandler(.allow)
        }
        func webView(_ view:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error){if !started {host.finish("",error.localizedDescription)}}
        func webView(_ view:WKWebView,didFinish navigation:WKNavigation!){
            guard !started,view.url?.absoluteString=="https://blkstone.net/admin/" else {return};started=true
            view.callAsyncJavaScript("""
            if(location.origin !== 'https://blkstone.net') throw Error('站点地址不符');
            const res=await fetch('/api/admin/community',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Blackstone-Admin':'1'},body:JSON.stringify(payload)});
            const r=await res.json();
            if(!res.ok || !r.ok || r.id!==payload.id) return {error:r.error||'网站尚未启用专栏发布，请保留草稿。'};
            return {status:r.status};
            """,arguments:["payload":host.draft.payload],in:nil,in:.page){[weak self] result in
                guard let self=self else {return};switch result {
                case .success(let value):let data=value as? [String:String];self.host.finish(data?["status"] ?? "",data?["error"] ?? "未收到确认，请核对后台记录。")
                case .failure(let e):self.host.finish("",e.localizedDescription)
                }
            }
        }
    }
}
struct Editor:View {
    @Binding var d:Draft
    var swap:()->Void
    var body:some View {
        VStack(alignment:.leading,spacing:15){
            HStack {Picker("板块",selection:$d.board){ForEach(boards,id:\.self){Text(labels[$0]!).tag($0)}}.onChange(of:d.board){d.byline=$0};Picker("署名",selection:$d.byline){ForEach(boards,id:\.self){Text(names[$0]!).tag($0)}}}
            TextField("文章标题",text:$d.title).font(.title2.bold())
            if d.board=="events" {
                TextField("北京时间  YYYY-MM-DD HH:mm",text:Binding(get:{d.when ?? ""},set:{d.when=$0}))
                TextField("城市与场地",text:Binding(get:{d.venue ?? ""},set:{d.venue=$0}))
                TextField("演出阵容",text:Binding(get:{d.lineup ?? ""},set:{d.lineup=$0}))
                TextField("购票链接（选填）",text:Binding(get:{d.ticket ?? ""},set:{d.ticket=$0}))
            }
            if d.board=="originals" {Toggle("标记为原创",isOn:Binding(get:{d.original == true},set:{d.original=$0}))}
            TextEditor(text:$d.text).font(.system(size:16)).lineSpacing(5).padding(8).background(Color.white).frame(minHeight:260).border(Color.gray.opacity(0.2))
            HStack {Button("选择配图（\(d.images.count)/6）",action:swap).help("每张不超过 2 MB");Button("仅发文字"){d.images=[];d.rights=false;d.reference=false;d.credit=nil;d.text=d.text.replacingOccurrences(of:"照片里这张，",with:"BBE 双碟版的")}.disabled(d.images.isEmpty);Spacer();Text("\(d.body.utf16.count) / 3000").foregroundColor(.secondary)}
            if !d.images.isEmpty {
                HStack {ForEach(d.images.indices,id:\.self){i in if let img=picture(d.images[i]){Image(nsImage:img).resizable().scaledToFit().frame(height:74)}}}
                TextField("图片来源",text:Binding(get:{d.credit ?? ""},set:{d.credit=$0}))
                Toggle(d.reference==true ? "已取得这组审稿图片的公开转载授权" : "已确认拥有配图使用权",isOn:Binding(get:{d.rights==true},set:{d.rights=$0}))
            }
            Text(signature).foregroundColor(.secondary)
        }.textFieldStyle(.roundedBorder)
    }
}
struct Review:View {
    let d:Draft
    var body:some View {
        VStack(alignment:.leading,spacing:19){
            Text(labels[d.board]!+"    /    "+names[d.byline]!).font(.headline).foregroundColor(green)
            Text(d.title.isEmpty ? "未命名稿件" : d.title).font(.system(size:27,weight:.bold)).lineSpacing(5).fixedSize(horizontal:false,vertical:true)
            if d.board=="events" {Text([d.when,d.venue,d.lineup,d.ticket].compactMap{$0}.joined(separator:"   ·   "))}
            if d.reference==true && d.rights != true {Label("内部审稿图片 · 公开转载待授权",systemImage:"photo").foregroundColor(.brown)}
            ForEach(d.images.indices,id:\.self){i in if let img=picture(d.images[i]){Image(nsImage:img).resizable().scaledToFit().frame(maxHeight:i==0 ? 330 : 210)}}
            Text(d.body).font(.system(size:17)).lineSpacing(7).fixedSize(horizontal:false,vertical:true).textSelection(.enabled)
        }.frame(maxWidth:720,alignment:.leading)
    }
}
struct Workspace:View {
    @StateObject var store=Desk()
    var body:some View {
        HStack(spacing:0){
            VStack(alignment:.leading,spacing:18){
                Text("BLACKSTONE   /   EDITOR").font(.system(size:10,weight:.bold,design:.monospaced)).tracking(1.5).opacity(0.65)
                Text("黑石编辑助手").font(.system(size:24,weight:.bold))
                Button(action:store.fresh){Label("新建稿件",systemImage:"plus").frame(maxWidth:.infinity).padding(10).background(Color.white.opacity(0.14)).cornerRadius(7)}.buttonStyle(.plain)
                HStack{Text("稿件箱  \(store.items.count)");Spacer();Button(action:store.load){Image(systemName:"arrow.clockwise")}.buttonStyle(.plain).help("重新读取稿件")}.opacity(0.8)
                ScrollView {VStack(spacing:10){ForEach(store.items){d in
                    Button{store.selected=d.id;store.editing=false;store.message=""}label:{VStack(alignment:.leading,spacing:8){Text(labels[d.board]!+"  ·  "+d.state).font(.caption).opacity(0.8);Text(d.title.isEmpty ? "未命名稿件" : d.title).lineLimit(3).multilineTextAlignment(.leading).font(.headline)}.padding(13).frame(maxWidth:.infinity,alignment:.leading).background(Color.white.opacity(store.selected==d.id ? 0.18 : 0.04)).cornerRadius(8)}.buttonStyle(.plain)
                }}}
                Button{NSWorkspace.shared.open(folder)}label:{Label("打开稿件文件夹",systemImage:"folder")}.buttonStyle(.plain)
            }.padding(20).frame(width:260).foregroundColor(.white).background(Color(red:0.09,green:0.18,blue:0.16))
            VStack(spacing:0){
                if let i=store.active {
                    let d=store.items[i]
                    HStack{Text(store.editing ? "编辑稿件" : "发布预览").font(.title3.bold());Spacer();if !d.locked {Button(store.editing ? "保存并预览" : "编辑"){if store.save(d){store.editing.toggle()}};if !store.editing {Button("确认发布"){store.confirm=true}.buttonStyle(.borderedProminent).tint(green).disabled(d.issue != nil)}}}.padding(20)
                    Divider()
                    ScrollView {Group {if store.editing {Editor(d:Binding(get:{store.items[i]},set:{next in store.items[i]=next;_=store.save(next)}),swap:{store.choose(i)})}else{Review(d:d)}}.padding(32).frame(maxWidth:.infinity)}.id(d.id+String(store.editing))
                    Divider();HStack{Text(store.message.isEmpty ? (d.issue ?? "本地已保存 · 确认后发送至黑石音乐社区") : store.message).foregroundColor(.secondary).textSelection(.enabled);Spacer();if !d.locked && !d.images.isEmpty && !store.editing {Button("仅发文字"){var copy=d;copy.images=[];copy.text=copy.text.replacingOccurrences(of:"照片里这张，",with:"BBE 双碟版的");copy.reference=false;copy.credit=nil;copy.rights=false;if store.save(copy){store.items[i]=copy}}}}.padding(15)
                }else{Text(store.message.isEmpty ? "暂无稿件，点击左侧新建稿件。" : store.message).frame(maxWidth:.infinity,maxHeight:.infinity)}
            }.frame(maxWidth:.infinity,maxHeight:.infinity).background(Color(red:0.986,green:0.981,blue:0.96))
        }.frame(minWidth:920,minHeight:630).preferredColorScheme(.light)
        .alert("发布到黑石音乐社区？",isPresented:$store.confirm){Button("取消",role:.cancel){};Button("确认发布"){store.auth=true}}message:{if let i=store.active {let d=store.items[i];Text(labels[d.board]!+" · "+names[d.byline]!+"\n"+d.title+"\n验证管理员身份后提交。")}}
        .sheet(isPresented:$store.auth){if let i=store.active {VStack{HStack{Text("黑石电台 · 管理员验证后提交稿件");Spacer();Button("关闭"){store.auth=false;store.message="如已提交，请核对后台记录。"}}.padding();AdminLogin(draft:store.items[i]){state,error in
            store.auth=false;if ["published","pending"].contains(state){store.items[i].status=state;if store.save(store.items[i]) {store.message=state=="published" ? "已发布至社区" : "已提交，等待后台审核"}}else{store.message=error}
        }}.frame(width:730,height:540)}}
    }
}
@main struct EditorApp:App {
    init(){
        if CommandLine.arguments.contains("--verify-drafts") {
            let desk=Desk();guard let d=desk.items.first,d.images.count==3,d.issue != nil,JSONSerialization.isValidJSONObject(d.payload) else {exit(1)}
            print("载入成功：",d.title,names[d.byline] ?? "",d.images.count,d.issue ?? "");exit(0)
        }
    }
    var body:some Scene {WindowGroup("黑石编辑助手"){Workspace()}.commands{CommandGroup(replacing:.newItem){}}}
}
