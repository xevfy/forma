//! Deterministic keyframe sampling shared by the canvas, prototypes and exports.
use crate::model::*;
use anyhow::{Context, Result, ensure};
use serde_json::{Value as V, json};
use std::{
    collections::HashSet,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

pub const PROPERTIES: &[&str] = &[
    "x",
    "y",
    "w",
    "h",
    "rotation",
    "opacity",
    "radius",
    "fill",
    "stroke",
    "strokeWidth",
    "fillOpacity",
    "blur",
    "backgroundBlur",
    "fontSize",
];

pub fn validate(node: &V) -> Result<()> {
    if let Some(duration) = node.get("animationDuration") {
        ensure!(
            duration
                .as_f64()
                .is_some_and(|v| v.is_finite() && (100. ..=60_000.).contains(&v)),
            "Длительность анимации должна быть от 100 до 60000 мс"
        );
    }
    if let Some(duration) = node.get("transitionDuration") {
        ensure!(
            duration
                .as_f64()
                .is_some_and(|v| v.is_finite() && (0. ..=10_000.).contains(&v)),
            "Неверная длительность перехода"
        );
    }
    let Some(keys) = node.get("keyframes").filter(|v| !v.is_null()) else {
        return Ok(());
    };
    let mut previous = -1.;
    let keys = keys.as_array().context("Ожидался список ключевых кадров")?;
    ensure!(keys.len() <= 500, "Максимум 500 ключей у одного слоя");
    for key in keys {
        let time = key["time"].as_f64().context("Нужно время ключа")?;
        ensure!(
            time.is_finite() && time > previous && (0. ..=60_000.).contains(&time),
            "Ключи должны иметь разное время и идти по порядку"
        );
        previous = time;
        let ease = s(key, "easing");
        ensure!(
            [
                "",
                "linear",
                "ease-in",
                "ease-out",
                "ease-in-out",
                "step",
                "bezier"
            ]
            .contains(&ease),
            "Неверное сглаживание"
        );
        if ease == "bezier" {
            bezier_curve(key).context("Для кривой нужны четыре значения от 0 до 1")?;
        }
        for (property, value) in key["values"].as_object().context("Нужны свойства ключа")?
        {
            ensure!(
                PROPERTIES.contains(&property.as_str()),
                "Свойство {property} не поддерживает анимацию"
            );
            if matches!(property.as_str(), "fill" | "stroke") {
                ensure!(
                    value
                        .as_str()
                        .is_some_and(|c| c == "none" || rgb(c).is_some() || c.starts_with('$')),
                    "Неверный цвет ключа"
                );
            } else {
                let number = value.as_f64().context("Ожидалось число в ключе")?;
                ensure!(
                    number.is_finite() && number.abs() <= 1e7,
                    "Неверное значение ключа"
                );
                if matches!(property.as_str(), "opacity" | "fillOpacity") {
                    ensure!((0. ..=1.).contains(&number), "Непрозрачность от 0 до 1");
                }
                if matches!(property.as_str(), "blur" | "backgroundBlur") {
                    ensure!((0. ..=300.).contains(&number), "Размытие от 0 до 300");
                }
                if matches!(property.as_str(), "w" | "h" | "fontSize") {
                    ensure!(number > 0., "Размер должен быть положительным");
                }
            }
        }
    }
    Ok(())
}
fn rgb(color: &str) -> Option<[f64; 4]> {
    let c = color.strip_prefix('#')?;
    if c.len() != 6 && c.len() != 8 {
        return None;
    }
    let byte = |i| u8::from_str_radix(c.get(i..i + 2)?, 16).ok().map(f64::from);
    Some([
        byte(0)?,
        byte(2)?,
        byte(4)?,
        if c.len() == 8 { byte(6)? } else { 255. },
    ])
}
fn color(doc: &V, value: &V) -> V {
    value
        .as_str()
        .and_then(|v| v.strip_prefix('$'))
        .and_then(|v| doc["colors"].get(v))
        .unwrap_or(value)
        .clone()
}
pub fn ease(t: f64, mode: &str) -> f64 {
    let t = t.clamp(0., 1.);
    match mode {
        "ease-in" => t * t * t,
        "ease-out" => 1. - (1. - t).powi(3),
        "ease-in-out" => {
            if t < 0.5 {
                4. * t * t * t
            } else {
                1. - (-2. * t + 2.).powi(3) / 2.
            }
        }
        "step" => {
            if t < 1. {
                0.
            } else {
                1.
            }
        }
        _ => t,
    }
}
fn bezier_curve(key: &V) -> Option<[f64; 4]> {
    let curve = key["curve"].as_array()?;
    let [x1, y1, x2, y2] = curve.as_slice() else {
        return None;
    };
    let values = [x1.as_f64()?, y1.as_f64()?, x2.as_f64()?, y2.as_f64()?];
    values
        .iter()
        .all(|v| (0. ..=1.).contains(v))
        .then_some(values)
}

fn key_ease(progress: f64, key: &V) -> f64 {
    let mode = s(key, "easing");
    if mode != "bezier" || !(0. ..1.).contains(&progress) || progress == 0. {
        return ease(progress, mode);
    }
    let Some([x1, y1, x2, y2]) = bezier_curve(key) else {
        return progress;
    };
    let cubic = |t: f64, a: f64, b: f64| {
        let u = 1. - t;
        3. * u * u * t * a + 3. * u * t * t * b + t * t * t
    };
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..20 {
        let t = (lo + hi) / 2.;
        if cubic(t, x1, x2) < progress {
            lo = t;
        } else {
            hi = t;
        }
    }
    cubic((lo + hi) / 2., y1, y2)
}
fn blend(a: &V, b: &V, t: f64) -> V {
    if t <= 0. {
        return a.clone();
    }
    if t >= 1. {
        return b.clone();
    }
    if let (Some(a), Some(b)) = (a.as_f64(), b.as_f64()) {
        return json!(a + (b - a) * t);
    }
    if let (Some(a), Some(b)) = (a.as_str().and_then(rgb), b.as_str().and_then(rgb)) {
        let c: Vec<_> = a
            .iter()
            .zip(b)
            .map(|(a, b)| (a + (b - a) * t).round() as u8)
            .collect();
        return json!(format!("#{:02X}{:02X}{:02X}{:02X}", c[0], c[1], c[2], c[3]));
    }
    a.clone()
}
fn baseline(node: &V, key: &str) -> V {
    node.get(key).cloned().unwrap_or_else(|| match key {
        "opacity" | "fillOpacity" => json!(1),
        "fill" | "stroke" => json!("none"),
        _ => json!(0),
    })
}
pub fn sample(doc: &V, node: &V, time: f64) -> V {
    let mut out = node.clone();
    let keys = node["keyframes"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    for &property in PROPERTIES {
        let mut start = (0., color(doc, &baseline(node, property)));
        for key in keys {
            let Some(value) = key["values"].get(property) else {
                continue;
            };
            let end = num(key, "time");
            let value = color(doc, value);
            if time >= end {
                start = (end, value);
                continue;
            }
            let progress = if end > start.0 {
                (time - start.0) / (end - start.0)
            } else {
                1.
            };
            out[property] = blend(&start.1, &value, key_ease(progress, key));
            break;
        }
        if !keys.is_empty()
            && keys.iter().any(|k| k["values"].get(property).is_some())
            && out[property] == node[property]
        {
            // Values at or after the final key use the last key's value.
            if keys
                .iter()
                .filter(|k| k["values"].get(property).is_some())
                .all(|k| time >= num(k, "time"))
            {
                out[property] = start.1;
            }
        }
    }
    if let Some(children) = out.get_mut("children").and_then(V::as_array_mut) {
        for (child, source) in children.iter_mut().zip(kids(node)) {
            *child = sample(doc, source, time)
        }
    }
    if keys
        .iter()
        .any(|k| k["values"].get("text").is_some() || k["values"].get("fontSize").is_some())
    {
        out.as_object_mut().unwrap().remove("figText");
    }
    out
}
pub fn duration(node: &V) -> f64 {
    fn last(node: &V) -> f64 {
        let keys = node["keyframes"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|k| num(k, "time"))
            .fold(num(node, "animationDuration"), f64::max);
        kids(node).iter().map(last).fold(keys, f64::max)
    }
    f(node, "animationDuration", 1000.).max(last(node))
}
pub fn tween(doc: &V, from: &V, to: &V, progress: f64) -> V {
    if progress <= 0. {
        return from.clone();
    }
    if progress >= 1. {
        return to.clone();
    }
    let mut result = to.clone();
    for &key in PROPERTIES {
        result[key] = blend(
            &color(doc, &baseline(from, key)),
            &color(doc, &baseline(to, key)),
            progress,
        );
    }
    if ty(to) == "text" && (from["fontSize"] != to["fontSize"] || from["text"] != to["text"]) {
        result.as_object_mut().unwrap().remove("figText");
    }
    if result["children"].is_array() {
        let old = kids(from);
        let mut used = HashSet::new();
        let mut next = Vec::new();
        for child in kids(to) {
            let matched = old.iter().enumerate().find(|(i, c)| {
                !used.contains(i) && s(c, "name") == s(child, "name") && ty(c) == ty(child)
            });
            if let Some((i, source)) = matched {
                used.insert(i);
                next.push(tween(doc, source, child, progress));
            } else {
                let mut layer = child.clone();
                layer["opacity"] = json!(f(child, "opacity", 1.) * progress);
                next.push(layer);
            }
        }
        for (i, child) in old.iter().enumerate().filter(|(i, _)| !used.contains(i)) {
            let mut layer = child.clone();
            fn rename(n: &mut V, prefix: &str) {
                n["id"] = json!(format!("{prefix}{}", id(n)));
                if let Ok(c) = list(n) {
                    for child in c {
                        rename(child, prefix)
                    }
                }
            }
            rename(&mut layer, &format!("old{i}_"));
            layer["opacity"] = json!(f(child, "opacity", 1.) * (1. - progress));
            next.push(layer);
        }
        result["children"] = json!(next);
    }
    result
}
pub fn ffmpeg() -> Option<std::path::PathBuf> {
    let filename = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    if let Ok(exe) = std::env::current_exe() {
        let path = exe.with_file_name(filename);
        if path.is_file() {
            return Some(path);
        }
    }
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|p| p.join(filename))
        .find(|p| p.is_file())
}
pub fn export(
    doc: &V,
    node: &V,
    path: &Path,
    format: &str,
    ms: f64,
    fps: u32,
    scale: f64,
) -> Result<()> {
    ensure!(["gif", "mp4"].contains(&format), "Выберите GIF или MP4");
    ensure!(
        (100. ..=60_000.).contains(&ms)
            && (1..=60).contains(&fps)
            && scale.is_finite()
            && (0.1..=4.).contains(&scale),
        "Неверные параметры экспорта"
    );
    let count = (ms * f64::from(fps) / 1000.).ceil() as usize;
    let (w, h) = (
        (num(node, "w") * scale).round().max(1.) as u32,
        (num(node, "h") * scale).round().max(1.) as u32,
    );
    ensure!(
        w <= 4096 && h <= 4096 && u64::from(w) * u64::from(h) * count as u64 <= 500_000_000,
        "Слишком большая анимация. Уменьшите масштаб, длительность или FPS."
    );
    let tmp = path.with_file_name(format!(".forma-{}.{}", uuid::Uuid::new_v4(), format));
    let encode = (|| -> Result<()> {
        let mut child = if format == "mp4" {
            Some(
                Command::new(ffmpeg().context(
                    "Для MP4 установите FFmpeg и добавьте его в PATH. GIF работает сразу.",
                )?)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "image2pipe",
                    "-framerate",
                    &fps.to_string(),
                    "-i",
                    "pipe:0",
                    "-an",
                    "-vf",
                    "pad=ceil(iw/2)*2:ceil(ih/2)*2:color=white",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-movflags",
                    "+faststart",
                    "-y",
                ])
                .arg(&tmp)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?,
            )
        } else {
            None
        };
        let mut gif = if format == "gif" {
            let mut e = gif::Encoder::new(std::fs::File::create(&tmp)?, w as u16, h as u16, &[])?;
            e.set_repeat(gif::Repeat::Infinite)?;
            Some(e)
        } else {
            None
        };
        let frames = (|| -> Result<()> {
            let mut previous_delay = 0;
            for i in 0..count {
                let time = i as f64 * ms / count.saturating_sub(1).max(1) as f64;
                let sampled = sample(doc, node, time);
                let svg = crate::render::scene(doc, &sampled, false)?;
                let png = crate::render::raster(&svg, scale)?;
                if let Some(writer) = gif.as_mut() {
                    let pixmap = resvg::tiny_skia::Pixmap::decode_png(&png)?;
                    let mut pixels = pixmap.data().to_vec();
                    // tiny-skia stores premultiplied RGBA. GIF expects straight alpha.
                    for pixel in pixels.as_chunks_mut::<4>().0 {
                        let a = u32::from(pixel[3]);
                        for channel in &mut pixel[..3] {
                            *channel = (u32::from(*channel) * 255)
                                .checked_div(a)
                                .unwrap_or(0)
                                .min(255) as u8;
                        }
                    }
                    let mut frame =
                        gif::Frame::from_rgba_speed(w as u16, h as u16, &mut pixels, 10);
                    let next = (((i + 1) as f64 * 100. / f64::from(fps)).round()) as u16;
                    frame.delay = (next - previous_delay).max(1);
                    previous_delay = next;
                    frame.dispose = gif::DisposalMethod::Background;
                    writer.write_frame(&frame)?;
                }
                if let Some(process) = child.as_mut() {
                    process
                        .stdin
                        .as_mut()
                        .context("Нет видеокодера")?
                        .write_all(&png)?;
                }
            }
            Ok(())
        })();
        if let Some(mut process) = child {
            drop(process.stdin.take());
            if frames.is_err() {
                let _ = process.kill();
                let _ = process.wait();
            } else {
                ensure!(process.wait()?.success(), "FFmpeg не смог записать MP4");
            }
        }
        frames?;
        if let Some(writer) = gif {
            writer.into_inner()?;
        }
        std::fs::rename(&tmp, path)?;
        Ok(())
    })();
    if encode.is_err() {
        let _ = std::fs::remove_file(tmp);
    }
    encode
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sample_preserves_base_and_interpolates_sparse_properties() {
        let doc = json!({"colors":{"brand":"#FFFFFF"}});
        let node = json!({"id":"a","x":0,"y":12,"fill":"#000000","opacity":1,"keyframes":[
            {"time":500,"values":{"x":100},"easing":"linear"},
            {"time":1000,"values":{"x":200,"fill":"$brand","opacity":0,"fillOpacity":0.5,"blur":20},"easing":"linear"}
        ]});
        validate(&node).unwrap();
        let half = sample(&doc, &node, 500.);
        assert_eq!(num(&half, "x"), 100.);
        assert_eq!(half["fill"], "#808080FF");
        assert_eq!(num(&half, "opacity"), 0.5);
        assert_eq!(num(&half, "fillOpacity"), 0.75);
        assert_eq!(num(&half, "blur"), 10.);
        assert_eq!(num(&sample(&doc, &node, 1500.), "x"), 200.);
        assert_eq!(num(&node, "x"), 0.);
        assert_eq!(half["y"], 12);
    }
    #[test]
    fn custom_curve_eases_the_animated_value() {
        let node = json!({"x":0,"keyframes":[
            {"time":1000,"values":{"x":100},"easing":"bezier","curve":[0.25,0.75,0.25,1]}
        ]});
        validate(&node).unwrap();
        assert_eq!(num(&sample(&json!({}), &node, 0.), "x"), 0.);
        assert!(num(&sample(&json!({}), &node, 500.), "x") > 70.);
        assert_eq!(num(&sample(&json!({}), &node, 1000.), "x"), 100.);
        let mut invalid = node;
        invalid["keyframes"][0]["curve"][2] = json!(1.1);
        assert!(validate(&invalid).is_err());
    }

    #[test]
    fn invalid_and_duplicate_keys_are_rejected() {
        for node in [
            json!({"keyframes":[{"time":10,"values":{"x":0}},{"time":10,"values":{"x":1}}]}),
            json!({"keyframes":[{"time":100,"values":{"src":"remote"}}]}),
            json!({"keyframes":[{"time":0,"values":{"w":-5}}]}),
        ] {
            assert!(validate(&node).is_err());
        }
    }
    #[test]
    fn smart_animation_matches_names_and_crossfades_unmatched_layers() {
        let from = json!({"type":"frame","w":100,"h":100,"children":[{"id":"a","name":"Dot","type":"ellipse","x":0,"w":10,"h":10}]});
        let to = json!({"type":"frame","w":100,"h":100,"children":[{"id":"b","name":"Dot","type":"ellipse","x":80,"w":20,"h":20},{"id":"text","name":"Label","type":"text","opacity":1}]});
        let mid = tween(&json!({}), &from, &to, 0.5);
        assert_eq!(num(&kids(&mid)[0], "x"), 40.);
        assert_eq!(num(&kids(&mid)[0], "w"), 15.);
        assert_eq!(num(&kids(&mid)[1], "opacity"), 0.5);
        assert_eq!(tween(&json!({}), &from, &to, 1.), to);
    }
    #[test]
    fn gif_export_encodes_distinct_frames() {
        let node = json!({"type":"frame","id":"frame","w":32,"h":24,"fill":"#FFFFFF","children":[{"type":"rect","id":"r","w":8,"h":8,"fill":"#FF0000","keyframes":[{"time":400,"values":{"x":20}}]}]});
        let path =
            std::env::temp_dir().join(format!("forma-animation-{}.gif", uuid::Uuid::new_v4()));
        export(&json!({}), &node, &path, "gif", 500., 10, 1.).unwrap();
        let file = std::fs::File::open(&path).unwrap();
        let mut options = gif::DecodeOptions::new();
        options.set_color_output(gif::ColorOutput::RGBA);
        let mut reader = options.read_info(file).unwrap();
        let mut frames = Vec::new();
        while let Some(frame) = reader.read_next_frame().unwrap() {
            frames.push(frame.buffer.to_vec());
        }
        assert_eq!(frames.len(), 5);
        assert_ne!(frames[0], frames[4]);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn mp4_export_when_requested() {
        if std::env::var_os("FORMA_TEST_MP4").is_none() {
            return;
        }
        let node = json!({"type":"frame","id":"frame","w":32,"h":24,"fill":"#FFFFFF","keyframes":[{"time":200,"values":{"fill":"#FF0000"}}]});
        let path =
            std::env::temp_dir().join(format!("forma-animation-{}.mp4", uuid::Uuid::new_v4()));
        export(&json!({}), &node, &path, "mp4", 300., 10, 1.).unwrap();
        let data = std::fs::read(&path).unwrap();
        assert_eq!(&data[4..8], b"ftyp");
        std::fs::remove_file(path).unwrap();
    }
}
