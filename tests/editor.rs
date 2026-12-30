//! Exercise the real desktop bridge and stdio MCP server with separate processes.
//! Each test uses a disposable database. No client or display server is required.
use serde_json::{Value as V, json};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdout, Command, Stdio};
struct Temp(PathBuf);
#[test]
fn version_is_available_without_creating_a_workspace() {
    let dir = Temp::new();
    let result = Command::new(env!("CARGO_BIN_EXE_forma"))
        .arg("--version")
        .env("FORMA_HOME", &dir.0)
        .output()
        .unwrap();
    assert!(result.status.success());
    assert_eq!(
        String::from_utf8(result.stdout).unwrap().trim(),
        format!("Forma {}", env!("CARGO_PKG_VERSION"))
    );
    assert!(!dir.0.exists());
}
#[test]
fn backups_capture_wal_media_and_restore_an_independent_project() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    let original = ui.bridge(json!({"action":"new","name":"Original"}));
    let file = &original["doc"]["id"];
    let data = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    ui.bridge(json!({"action":"edit","file":file,"rev":1,"ops":[{"op":"images","values":{"photo":data}},{"op":"add","node":{"id":"img","type":"image","w":40,"h":40,"src":"asset:photo"}}]}));
    let snapshot = ui.bridge(json!({"action":"backup"}));
    let name = &snapshot["name"];
    ui.bridge(json!({"action":"edit","file":file,"rev":2,"ops":[{"op":"update","id":"img","props":{"w":80}}]}));
    let files = ui.bridge(json!({"action":"backup_files","snapshot":name}));
    assert!(
        files
            .as_array()
            .unwrap()
            .iter()
            .any(|entry| &entry["id"] == file)
    );
    let restored = ui.bridge(json!({"action":"recover","snapshot":name,"source":file}));
    assert_ne!(&restored["doc"]["id"], file);
    assert_eq!(restored["doc"]["images"]["photo"], data);
    assert_eq!(
        restored["doc"]["children"][0]["children"][0]["w"].as_f64(),
        Some(40.)
    );
    assert_eq!(
        ui.bridge(json!({"action":"open","file":file}))["doc"]["children"][0]["children"][0]["w"]
            .as_f64(),
        Some(80.)
    );
    assert!(
        ui.ask(json!({"action":"backup_files","snapshot":"../studio.sqlite3"}))["error"]
            .is_string()
    );
    drop(ui);
    // Reopen the snapshot as a complete workspace. Its undo history is intact.
    let restored_dir = Temp::new();
    std::fs::create_dir_all(&restored_dir.0).unwrap();
    std::fs::copy(
        snapshot["path"].as_str().unwrap(),
        restored_dir.0.join("studio.sqlite3"),
    )
    .unwrap();
    let mut recovered = Session::start(&restored_dir, "--bridge");
    let state = recovered.bridge(json!({"action":"open","file":file}));
    assert_eq!(state["doc"]["images"]["photo"], data);
    assert!(state["undo"].as_bool().unwrap());
    recovered.bridge(json!({"action":"undo","file":file,"rev":2}));
    assert!(
        recovered.bridge(json!({"action":"load"}))["doc"]["children"][0]["children"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    let mut again = Session::start(&dir, "--bridge");
    assert!(
        again.bridge(json!({"action":"backups"}))["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["automatic"] == true)
    );
    let mut latest = V::Null;
    for _ in 0..3 {
        latest = again.bridge(json!({"action":"backup"}));
    }
    let remaining = again.bridge(json!({"action":"backups"}));
    let manual = remaining["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|item| item["automatic"] == false)
        .collect::<Vec<_>>();
    assert_eq!(manual.len(), 3);
    assert_eq!(manual[0]["name"], latest["name"]);
    assert!(manual.iter().all(|item| item["name"] != snapshot["name"]));
}
impl Temp {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("forma-{}", uuid::Uuid::new_v4())))
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
struct Session {
    child: Child,
    out: BufReader<ChildStdout>,
}
impl Drop for Session {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}
impl Session {
    fn start(dir: &Temp, arg: &str) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_forma"))
            .arg(arg)
            .env("FORMA_HOME", &dir.0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let out = BufReader::new(child.stdout.take().unwrap());
        Self { child, out }
    }
    fn ask(&mut self, q: V) -> V {
        writeln!(self.child.stdin.as_mut().unwrap(), "{q}").unwrap();
        let mut r = String::new();
        self.out.read_line(&mut r).unwrap();
        serde_json::from_str(&r).unwrap()
    }
    fn bridge(&mut self, q: V) -> V {
        let r = self.ask(q);
        assert!(r.get("error").is_none(), "{}", r["error"]);
        r["data"].clone()
    }
    fn tool(&mut self, name: &str, a: V) -> V {
        let out=self.ask(json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":name,"arguments":a}}));
        assert!(out["result"]["isError"] != true, "{out}");
        let v = &out["result"]["content"][0];
        if v["type"] == "image" {
            return v.clone();
        }
        serde_json::from_str(v["text"].as_str().unwrap()).unwrap_or(v["text"].clone())
    }
}
#[test]
fn shared_document_concurrency_and_reopen() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    let open = ui.bridge(json!({"action":"new","name":"Работа"}));
    let key = &open["doc"]["id"];
    let mut ai = Session::start(&dir, "--mcp");
    let hello=ai.ask(json!({"jsonrpc":"2.0","method":"initialize","params":{"protocolVersion":"2025-11-25"},"id":1}));
    assert_eq!(hello["result"]["protocolVersion"], "2025-11-25");
    ai.tool("apply_design",json!({"file":key,"rev":1,"ops":[{"op":"add","node":{"id":"a","type":"rect","fill":"#FD7052","w":80,"h":60}}]}));
    let changed = ui.bridge(json!({"action":"poll","file":key,"rev":1}));
    assert!(changed["scene"].as_str().unwrap().contains("#FD7052"));
    assert_eq!(changed["rev"], 2);
    let stale =
        ui.ask(json!({"action":"edit","file":key,"rev":1,"ops":[{"op":"remove","id":"a"}]}));
    assert!(stale["error"].as_str().unwrap().contains("Конфликт"));
    ui.bridge(json!({"action":"edit","file":key,"rev":2,"ops":[{"op":"update","id":"a","props":{"w":124}}]}));
    drop(ui);
    assert_eq!(
        ai.tool("read_design", json!({"id":"a"}))["doc"]["w"].as_f64(),
        Some(124.)
    );
    let png = ai.tool("render_design", json!({"id":"a"}));
    assert!(png["data"].as_str().unwrap().starts_with("iVBOR"));
    ai.tool("undo_design", json!({"file":key,"rev":3}));
    drop(ai);
    let mut again = Session::start(&dir, "--bridge");
    let st = again.bridge(json!({"action":"load"}));
    assert_eq!(
        st["doc"]["children"][0]["children"][0]["w"].as_f64(),
        Some(80.)
    );
    assert_eq!(st["rev"], 4);
    assert_eq!(st["redo"], true)
}
#[test]
fn reject_invalid_batches_atomically() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    ui.bridge(json!({"action":"new","name":"Untitled"}));
    for bad in [
        json!({"op":"add","node":{"id":"one","type":"rect"}}),
        json!({"op":"move","id":"one","parent":"one"}),
        json!({"op":"add","node":{"type":"image","src":"file:///tmp/x"}}),
        json!({"op":"add","node":{"type":"instance","master":"one"},"parent":"one"}),
    ] {
        let r=ui.ask(json!({"action":"edit","rev":1,"ops":[{"op":"add","node":{"id":"one","type":"component"}},bad]}));
        assert!(r["error"].is_string());
        let state = ui.bridge(json!({"action":"load"}));
        assert_eq!(state["rev"], 1);
        assert_eq!(state["doc"]["children"][0]["children"], json!([]))
    }
}
#[test]
fn auto_layout_mask_components_and_exports() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    ui.bridge(json!({"action":"new","name":"Components"}));
    let state=ui.bridge(json!({"action":"edit","rev":1,"ops":[
 {"op":"color","name":"primary","value":"#5375FF"},
 {"op":"add","node":{"type":"component","id":"button","w":200,"h":60,"fill":"$primary","layout":"row","gap":10,"padding":12,"children":[{"type":"ellipse","w":24,"h":24},{"type":"text","id":"label","text":"Main","fillW":true}]}},
 {"op":"add","node":{"type":"instance","id":"other","master":"button","overrides":{"label":{"text":"<OK>"}}}},
 {"op":"add","node":{"type":"group","id":"picture","mask":true,"children":[{"type":"ellipse"},{"type":"rect"}]}}
 ]}));
    let svg = state["scene"].as_str().unwrap();
    for expected in ["clipPath", "Main", "&lt;OK&gt;", "#5375FF"] {
        assert!(svg.contains(expected))
    }
    let text = &state["doc"]["children"][0]["children"][0]["children"][1];
    assert_eq!(text["w"].as_f64(), Some(142.));
    assert_eq!(text["x"].as_f64(), Some(46.));
    let html = ui.bridge(json!({"action":"code","id":"button","format":"html"}));
    assert!(html.as_str().unwrap().contains("display: flex"));
    ui.bridge(json!({"action":"edit","rev":2,"ops":[{"op":"detach","id":"other"}]}));
    let other = ui.bridge(json!({"action":"code","id":"other","format":"svg"}));
    assert!(other.as_str().unwrap().contains("&lt;OK&gt;"));
}
#[test]
fn path_math_and_layout_constraints() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    ui.bridge(json!({"action":"new","name":"Vectors"}));
    let st=ui.bridge(json!({"action":"edit","rev":1,"ops":[
 {"op":"add","node":{"id":"f","type":"frame","w":100,"h":120,"children":[{"type":"ellipse","x":10,"pinX":"end"}]}},
 {"op":"add","node":{"type":"rect","id":"a","w":100,"h":100}},
 {"op":"add","node":{"type":"rect","id":"b","x":50,"w":100,"h":100}}
 ]}));
    assert_eq!(st["rev"], 2);
    let r=ui.bridge(json!({"action":"edit","rev":2,"ops":[{"op":"update","id":"f","props":{"w":200}},{"op":"boolean","ids":["a","b"],"mode":"intersect"}]}));
    let nodes = &r["doc"]["children"][0]["children"];
    assert_eq!(nodes[0]["children"][0]["x"].as_f64(), Some(110.));
    assert_eq!(nodes[1]["type"], "path");
    assert!((nodes[1]["w"].as_f64().unwrap() - 50.).abs() < 0.01)
}

#[test]
fn library_and_tabs_survive_restart() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    let f = ui.bridge(json!({"action":"new","name":"Folder test"}))["doc"]["id"].clone();
    for cmd in [
        json!({"action":"organize","kind":"folder","name":"UI"}),
        json!({"action":"organize","kind":"move","file":f,"name":"UI"}),
        json!({"action":"organize","kind":"starred","file":f}),
        json!({"action":"organize","kind":"renameFolder","old":"UI","name":"App"}),
    ] {
        ui.bridge(cmd);
    }
    let tabs = json!({"tabs":[{"id":"alto"},{"id":f}],"views":{"alto_mobile":{"z":0.76}}});
    ui.bridge(json!({"action":"workspace","value":tabs}));
    drop(ui);
    let mut again = Session::start(&dir, "--bridge");
    assert_eq!(again.bridge(json!({"action":"workspace"})), tabs);
    let files = again.bridge(json!({"action":"library"}));
    assert_eq!(files["files"][0]["folder"], "App");
    assert_eq!(files["files"][0]["starred"], true);
    assert_eq!(files["files"][0]["rev"], 1);
    let files = again.bridge(json!({"action":"organize","file":f,"kind":"archived"}));
    assert_eq!(files["files"][0]["archived"], true);
    assert_eq!(
        again.bridge(json!({"action":"load","file":f}))["doc"]["name"],
        "Folder test"
    )
}

#[test]
fn import_is_staged_and_does_not_replace_the_original() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    let original = ui.bridge(json!({"action":"files"}));
    let mut svg=ui.bridge(json!({"action":"convert","format":"svg","name":"Test","data":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"40\" height=\"40\"><path d=\"M4 5L21 23L24 25Z\" fill=\"red\"/></svg>"}));
    assert_eq!(
        svg["children"][0]["children"][0]["children"][0]["type"],
        "path"
    );
    assert_eq!(ui.bridge(json!({"action":"files"})), original);
    assert!(
        svg.as_object_mut()
            .unwrap()
            .remove("preview")
            .unwrap()
            .is_string()
    );
    let project = ui.bridge(json!({"action":"import","doc":svg}));
    assert_ne!(project["doc"]["id"], "alto");
    let broken = ui.ask(json!({"action":"convert","format":"svg","data":"broken"}));
    assert!(broken["error"].is_string());
    assert_eq!(
        ui.bridge(json!({"action":"files"}))["active"],
        project["doc"]["id"]
    );
}

fn apply(ui: &mut Session, state: &V, ops: V) -> V {
    ui.bridge(json!({"action":"edit","file":state["doc"]["id"],"rev":state["rev"],"ops":ops}))
}
fn nodes(state: &V) -> &V {
    &state["doc"]["children"][0]["children"]
}
#[test]
fn linked_layers_follow_master_and_keep_local_edits() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    let st=ui.bridge(json!({"action":"import","doc":{"name":"Button","type":"document","children":[
        {"type":"page","name":"Page","children":[
          {"id":"button","type":"component","name":"CTA","w":200,"h":48,"layout":"row","padLeft":12,"padRight":18,"children":[
             {"type":"text","id":"label","name":"Label","text":"Default","w":120,"h":22}]}
        ]},{"type":"page","name":"Empty","children":[]}
    ]}}));
    let st = apply(
        &mut ui,
        &st,
        json!([
            {"op":"add","index":0,"node":{"id":"first","type":"instance","name":"One","x":20,"y":50,"linked":true,"master":"button"}},
            {"op":"add","index":1,"node":{"id":"second","type":"instance","name":"Two","linked":true,"master":"button"}}
        ]),
    );
    let st = apply(
        &mut ui,
        &st,
        json!([{"op":"update","id":nodes(&st)[0]["children"][0]["id"],"props":{"text":"Local"}}]),
    );
    assert_eq!(st["doc"]["children"].as_array().unwrap().len(), 2);
    let list = nodes(&st);
    assert_eq!(list[0]["type"], "instance");
    assert_eq!(list[1]["layout"], "row");
    let main = list[2]["id"].clone();
    let text = list[2]["children"][0]["id"].clone();
    let other = list[1]["children"][0]["id"].clone();
    let first = list[0]["id"].clone();
    assert_eq!(list[0]["children"][0]["sourceLayer"], text);
    let st = apply(
        &mut ui,
        &st,
        json!([
            {"op":"update","id":text,"props":{"text":"Master edit","fill":"#018832"}},
            {"op":"add","parent":main,"node":{"id":"icon","type":"ellipse","w":15,"h":15}}
        ]),
    );
    let list = nodes(&st);
    assert_eq!(list[0]["children"][0]["text"], "Local");
    assert_eq!(list[0]["children"][0]["fill"], "#018832");
    assert_eq!(list[1]["children"][0]["text"], "Master edit");
    assert_eq!(list[1]["children"][0]["id"], other);
    assert_eq!(list[1]["children"][1]["sourceLayer"], "icon");
    let st = apply(
        &mut ui,
        &st,
        json!([
            {"op":"update","id":other,"props":{"text":"New override"}},
            {"op":"update","id":text,"props":{"text":"Next"}},
            {"op":"remove","id":"icon"},
            {"op":"reset_instance","id":first}
        ]),
    );
    assert_eq!(nodes(&st)[0]["children"][0]["text"], "Next");
    assert_eq!(nodes(&st)[1]["children"][0]["text"], "New override");
    assert_eq!(nodes(&st)[1]["children"].as_array().unwrap().len(), 1);
    let st = apply(
        &mut ui,
        &st,
        json!([{"op":"detach","id":first},{"op":"update","id":text,"props":{"text":"After"}}]),
    );
    assert_eq!(nodes(&st)[0]["type"], "frame");
    assert_eq!(nodes(&st)[0]["children"][0]["text"], "Next");
    let reopened = ui.bridge(json!({"action":"load"}));
    assert_eq!(reopened["doc"], st["doc"]);
}
#[test]
fn measured_layout_reflows_on_edit_without_losing_absolute_or_hidden_children() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    let st=ui.bridge(json!({"action":"import","doc":{"name":"Measured layout","type":"document","children":[
        {"type":"page","name":"Page","children":[{"type":"frame","w":300,"h":100,"layout":"row","figLayout":true,"padLeft":8,"padRight":12,"padTop":6,"padBottom":4,"gap":10,"children":[
            {"type":"rect","w":60,"h":10,"x":9.125,"y":6},
            {"type":"rect","w":210,"h":50,"x":78,"y":6,"fillW":true,"fillH":true,"maxW":250},
            {"type":"rect","w":11,"h":8,"absolute":true,"x":267,"y":28,"pinX":"end","pinY":"start"},
            {"type":"rect","w":35,"h":10,"hidden":true,"x":42,"y":7}
        ]}]}]}}));
    let frame = &nodes(&st)[0];
    assert_eq!(frame["children"][0]["x"], 9.125);
    let id = frame["id"].clone();
    let st = apply(
        &mut ui,
        &st,
        json!([{"op":"update","id":id,"props":{"fill":"#FFFFFF"}}]),
    );
    assert_eq!(nodes(&st)[0]["children"][0]["x"], 9.125);
    let st = apply(
        &mut ui,
        &st,
        json!([{"op":"update","id":id,"props":{"w":360,"gap":20}}]),
    );
    let layers = &nodes(&st)[0]["children"];
    assert_eq!(layers[0]["x"], 8.0);
    assert_eq!(layers[1]["x"], 88.0);
    assert_eq!(layers[1]["w"], 250.0);
    assert_eq!(layers[1]["h"], 90.0);
    assert_eq!(layers[2]["x"], 327.0);
    assert_eq!(layers[2]["y"], 28.0);
    assert_eq!(layers[3]["hidden"], true);
    let st = apply(
        &mut ui,
        &st,
        json!([{"op":"update","id":id,"props":{"w":200,"layoutWrap":true,"lineGap":12,"hugH":true}},{"op":"update","id":layers[1]["id"],"props":{"fillW":false,"fillH":false,"w":150,"h":40}}]),
    );
    let frame = &nodes(&st)[0];
    assert_eq!(frame["children"][1]["x"], 8.0);
    assert_eq!(frame["children"][1]["y"], 28.0);
    assert_eq!(frame["h"], 72.0);
}
#[test]
fn tall_library_cover_uses_a_visible_frame_but_preview_keeps_all_screens() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    fn svg(data: V) -> String {
        let raw = data
            .as_str()
            .unwrap()
            .strip_prefix("data:image/svg+xml;base64,")
            .unwrap();
        String::from_utf8(STANDARD.decode(raw).unwrap()).unwrap()
    }
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    let page = json!({"name":"Screens","type":"page","children":[
        {"type":"frame","w":200,"h":120,"hidden":true,"fill":"#FF1100","children":[]},
        {"type":"frame","w":200,"h":120,"fill":"#0011FF","children":[]},
        {"type":"frame","w":200,"h":120,"y":1500,"fill":"#00FF11","children":[]}
    ]});
    let opened = ui.bridge(
        json!({"action":"import","doc":{"name":"Tall","type":"document","children":[page]}}),
    );
    let cover = svg(ui.bridge(json!({"action":"thumbnail","file":opened["doc"]["id"]})));
    assert!(cover.contains("#0011FF"));
    assert!(!cover.contains("#00FF11"));
    assert!(!cover.contains("#FF1100"));
    let preview = svg(ui.bridge(json!({"action":"preview_page","page":page})));
    assert!(preview.contains("#0011FF") && preview.contains("#00FF11"));
    let mut compact = page;
    compact["children"][2]["y"] = json!(130);
    ui.bridge(
        json!({"action":"import","doc":{"name":"Short","type":"document","children":[compact]}}),
    );
    let full = svg(ui.bridge(json!({"action":"thumbnail"})));
    assert!(full.contains("#0011FF") && full.contains("#00FF11"));
}
#[test]
fn shared_images_survive_undo_export_and_reopen() {
    let dir = Temp::new();
    let mut ui = Session::start(&dir, "--bridge");
    let base = ui.bridge(json!({"action":"new","name":"Images"}));
    let file = &base["doc"]["id"];
    let data = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let op =
        json!({"op":"add","node":{"id":"img","type":"image","src":"asset:photo","w":25,"h":20}});
    assert!(ui.ask(json!({"action":"edit","file":file,"rev":1,"ops":[op]}))["error"].is_string());
    let st=ui.bridge(json!({"action":"edit","file":file,"rev":1,"ops":[{"op":"images","values":{"photo":data}},op]}));
    assert_eq!(st["doc"]["images"]["photo"], data);
    let st=ui.bridge(json!({"action":"edit","file":file,"rev":2,"ops":[{"op":"update","id":"img","props":{"w":42}}],"knownImages":["photo"]}));
    assert_eq!(st["doc"]["images"], json!({"photo":null}));
    assert!(
        st["scene"]
            .as_str()
            .unwrap()
            .contains("data-asset=\"photo\"")
    );
    let st = ui.bridge(json!({"action":"undo","file":file,"rev":3}));
    assert_eq!(st["doc"]["images"]["photo"], data);
    assert_eq!(
        st["doc"]["children"][0]["children"][0]["w"].as_f64(),
        Some(25.)
    );
    drop(ui);
    let mut second = Session::start(&dir, "--bridge");
    let st = second.bridge(json!({"action":"open","file":file}));
    assert_eq!(st["doc"]["images"]["photo"], data);
    let portable = second.bridge(json!({"action":"code","file":file,"id":file,"format":"forma"}));
    let doc: V = serde_json::from_str(portable.as_str().unwrap()).unwrap();
    assert_eq!(doc["images"]["photo"], data);
    let mut ai = Session::start(&dir, "--mcp");
    let res = ai.tool("read_design", json!({"file":file}));
    assert!(!res.to_string().contains("data:image/"));
    assert_eq!(
        ai.tool("render_design", json!({"file":file,"id":"img"}))["type"],
        "image"
    );
}
