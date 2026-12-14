#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    scylla_lib::run()
}
