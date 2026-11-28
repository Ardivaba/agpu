//! Where a frame's time goes: named sections timed on the UI thread, for the `perf` / `perf-reset` script actions
//! and the AGPU_PERF line at quit. Costs two `Instant::now()` per section; the samples are capped.
use std::time::Instant;

#[derive(Default)]
pub struct Perf {
    /// (name, milliseconds per sample)
    sections: Vec<(&'static str, Vec<f32>)>,
}

const CAP: usize = 20_000;

impl Perf {
    pub fn add(&mut self, name: &'static str, ms: f64) {
        let index = match self.sections.iter().position(|(n, _)| *n == name) {
            Some(index) => index,
            None => {
                self.sections.push((name, Vec::new()));
                self.sections.len() - 1
            }
        };
        let samples = &mut self.sections[index].1;
        if samples.len() < CAP {
            samples.push(ms as f32);
        }
    }

    /// Adds the time since `since` and returns now, for timing sections one after another.
    pub fn lap(&mut self, name: &'static str, since: Instant) -> Instant {
        let now = Instant::now();
        self.add(name, (now - since).as_secs_f64() * 1000.0);
        now
    }

    pub fn reset(&mut self) {
        for (_, samples) in &mut self.sections {
            samples.clear();
        }
    }

    /// `{name: {n, mean, p99, max, over50}}`, sections in the order they first ran.
    pub fn report(&self) -> String {
        let mut out = String::from("{");
        for (i, (name, samples)) in self.sections.iter().enumerate() {
            let mut sorted = samples.clone();
            sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
            let n = sorted.len();
            let mean = if n == 0 { 0.0 } else { sorted.iter().sum::<f32>() / n as f32 };
            let p99 = if n == 0 { 0.0 } else { sorted[((n - 1) as f32 * 0.99).round() as usize] };
            let max = sorted.last().copied().unwrap_or(0.0);
            let over = sorted.iter().filter(|v| **v > 50.0).count();
            out.push_str(&format!("{}\"{name}\":{{\"n\":{n},\"mean\":{mean:.3},\"p99\":{p99:.2},\"max\":{max:.1},\"over50\":{over}}}", if i == 0 { "" } else { "," }));
        }
        out.push('}');
        out
    }
}
