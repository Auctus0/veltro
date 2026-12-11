//! Dependency graph, Tarjan SCC cycle detection, and topological recalculation order.

use std::collections::{HashMap, HashSet, VecDeque};

use crate::types::{CellAddr, CellRange};

/// Tracks cell precedents/dependents (including ranges) and computes topological eval order.
#[derive(Default, Debug, Clone)]
pub struct DependencyGraph {
    /// Direct cell precedents per formula cell.
    precedents_cells: HashMap<CellAddr, Vec<CellAddr>>,
    /// Range precedents per formula cell.
    precedents_ranges: HashMap<CellAddr, Vec<CellRange>>,
    /// Reverse index: cell -> direct formula dependents.
    dependents_cells: HashMap<CellAddr, HashSet<CellAddr>>,
    /// Per-sheet set of formula cells that reference at least one range.
    range_formulas_by_sheet: HashMap<usize, HashSet<CellAddr>>,
}

/// A strongly connected component in evaluation order.
#[derive(Debug, Clone)]
pub struct RecalcScc {
    pub cells: Vec<CellAddr>,
    pub is_cycle: bool,
}

impl DependencyGraph {
    pub fn new() -> Self {
        Self::default()
    }

    /// Replaces the tracked precedents for `cell`.
    pub fn set_dependencies(
        &mut self,
        cell: CellAddr,
        cells: Vec<CellAddr>,
        ranges: Vec<CellRange>,
    ) {
        self.clear_dependencies(cell);

        if !cells.is_empty() {
            for &p in &cells {
                self.dependents_cells.entry(p).or_default().insert(cell);
            }
            self.precedents_cells.insert(cell, cells);
        }

        if !ranges.is_empty() {
            for r in &ranges {
                self.range_formulas_by_sheet
                    .entry(r.sheet)
                    .or_default()
                    .insert(cell);
            }
            self.precedents_ranges.insert(cell, ranges);
        }
    }

    /// Removes all dependency edges originating from `cell`.
    pub fn clear_dependencies(&mut self, cell: CellAddr) {
        if let Some(old_cells) = self.precedents_cells.remove(&cell) {
            for p in old_cells {
                if let Some(set) = self.dependents_cells.get_mut(&p) {
                    set.remove(&cell);
                    if set.is_empty() {
                        self.dependents_cells.remove(&p);
                    }
                }
            }
        }
        if let Some(old_ranges) = self.precedents_ranges.remove(&cell) {
            for r in old_ranges {
                if let Some(set) = self.range_formulas_by_sheet.get_mut(&r.sheet) {
                    set.remove(&cell);
                    if set.is_empty() {
                        self.range_formulas_by_sheet.remove(&r.sheet);
                    }
                }
            }
        }
    }

    /// Returns direct cell precedents of `cell`.
    pub fn precedents_of(&self, cell: CellAddr) -> Vec<CellAddr> {
        self.precedents_cells.get(&cell).cloned().unwrap_or_default()
    }

    /// Returns all immediate dependents of `cell` (via direct cell ref or range ref).
    pub fn immediate_dependents(&self, cell: CellAddr) -> Vec<CellAddr> {
        let mut out: HashSet<CellAddr> = self
            .dependents_cells
            .get(&cell)
            .cloned()
            .unwrap_or_default();

        if let Some(range_holders) = self.range_formulas_by_sheet.get(&cell.sheet) {
            for &holder in range_holders {
                if let Some(ranges) = self.precedents_ranges.get(&holder) {
                    if ranges.iter().any(|r| r.contains(cell)) {
                        out.insert(holder);
                    }
                }
            }
        }
        out.into_iter().collect()
    }

    /// Collects all cells transitively affected when `seeds` change.
    pub fn collect_affected(&self, seeds: &[CellAddr]) -> HashSet<CellAddr> {
        let mut visited = HashSet::new();
        let mut queue = VecDeque::new();
        for &s in seeds {
            if visited.insert(s) {
                queue.push_back(s);
            }
        }
        while let Some(cur) = queue.pop_front() {
            for dep in self.immediate_dependents(cur) {
                if visited.insert(dep) {
                    queue.push_back(dep);
                }
            }
        }
        visited
    }

    /// Computes strongly connected components of `affected` in evaluation order
    /// (precedents before dependents). Cycles are flagged with `is_cycle = true`.
    pub fn topological_sccs(&self, affected: &HashSet<CellAddr>) -> Vec<RecalcScc> {
        // Build adjacency list: node -> precedents within `affected`
        let mut adj: HashMap<CellAddr, Vec<CellAddr>> = HashMap::with_capacity(affected.len());
        let mut self_loops: HashSet<CellAddr> = HashSet::new();

        for &node in affected {
            let mut preds = Vec::new();
            if let Some(cells) = self.precedents_cells.get(&node) {
                for &p in cells {
                    if p == node {
                        self_loops.insert(node);
                    } else if affected.contains(&p) {
                        preds.push(p);
                    }
                }
            }
            if let Some(ranges) = self.precedents_ranges.get(&node) {
                for &cand in affected {
                    if ranges.iter().any(|r| r.contains(cand)) {
                        if cand == node {
                            self_loops.insert(node);
                        } else {
                            preds.push(cand);
                        }
                    }
                }
            }
            adj.insert(node, preds);
        }

        // Tarjan's SCC algorithm
        struct TarjanState<'a> {
            adj: &'a HashMap<CellAddr, Vec<CellAddr>>,
            self_loops: &'a HashSet<CellAddr>,
            index: usize,
            indices: HashMap<CellAddr, usize>,
            lowlink: HashMap<CellAddr, usize>,
            on_stack: HashSet<CellAddr>,
            stack: Vec<CellAddr>,
            out: Vec<RecalcScc>,
        }

        fn strongconnect(v: CellAddr, st: &mut TarjanState<'_>) {
            st.indices.insert(v, st.index);
            st.lowlink.insert(v, st.index);
            st.index += 1;
            st.stack.push(v);
            st.on_stack.insert(v);

            if let Some(neighbors) = st.adj.get(&v) {
                for &w in neighbors {
                    if !st.indices.contains_key(&w) {
                        strongconnect(w, st);
                        let lw = st.lowlink[&w];
                        let lv = st.lowlink[&v];
                        if lw < lv {
                            st.lowlink.insert(v, lw);
                        }
                    } else if st.on_stack.contains(&w) {
                        let iw = st.indices[&w];
                        let lv = st.lowlink[&v];
                        if iw < lv {
                            st.lowlink.insert(v, iw);
                        }
                    }
                }
            }

            if st.lowlink[&v] == st.indices[&v] {
                let mut component = Vec::new();
                while let Some(w) = st.stack.pop() {
                    st.on_stack.remove(&w);
                    component.push(w);
                    if w == v {
                        break;
                    }
                }
                let is_cycle = component.len() > 1
                    || (component.len() == 1 && st.self_loops.contains(&component[0]));
                st.out.push(RecalcScc {
                    cells: component,
                    is_cycle,
                });
            }
        }

        let mut nodes: Vec<CellAddr> = affected.iter().copied().collect();
        nodes.sort();

        let mut state = TarjanState {
            adj: &adj,
            self_loops: &self_loops,
            index: 0,
            indices: HashMap::with_capacity(nodes.len()),
            lowlink: HashMap::with_capacity(nodes.len()),
            on_stack: HashSet::with_capacity(nodes.len()),
            stack: Vec::with_capacity(nodes.len()),
            out: Vec::new(),
        };

        for node in nodes {
            if !state.indices.contains_key(&node) {
                strongconnect(node, &mut state);
            }
        }

        state.out
    }
}
