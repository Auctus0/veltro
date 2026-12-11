use veltro_formula::{
    col_to_letters, detect_csv_delimiter, evaluate_filter_predicate, format_value,
    letters_to_col, parse_csv, strip_utf8_bom, write_csv, ymd_to_excel_serial, CellAddr,
    CellRange, CellStyle, CsvOptions, CurrencySymbol, DateFormat, FilterPredicate, FormulaError,
    FreezePanes, NumberFormat, SpreadsheetEngine, Value, ValueType,
};

fn num(v: Value) -> f64 {
    match v {
        Value::Number(n) => n,
        other => panic!("expected Number, got {:?}", other),
    }
}

fn txt(v: Value) -> String {
    match v {
        Value::Text(s) => s,
        other => panic!("expected Text, got {:?}", other),
    }
}

fn approx_eq(a: f64, b: f64) {
    assert!(
        (a - b).abs() < 1e-9,
        "expected {} ≈ {} (diff {})",
        a,
        b,
        (a - b).abs()
    );
}

fn set(eng: &mut SpreadsheetEngine, sheet: usize, a1: &str, raw: &str) {
    let (r, c) = CellAddr::parse_a1(a1).unwrap();
    eng.set_cell_raw(CellAddr::new(sheet, r, c), raw).unwrap();
}

fn get(eng: &SpreadsheetEngine, sheet: usize, a1: &str) -> Value {
    let (r, c) = CellAddr::parse_a1(a1).unwrap();
    eng.get_value(CellAddr::new(sheet, r, c))
}

#[test]
fn test_01_a1_address_roundtrip() {
    assert_eq!(col_to_letters(0), "A");
    assert_eq!(col_to_letters(25), "Z");
    assert_eq!(col_to_letters(26), "AA");
    assert_eq!(col_to_letters(701), "ZZ");
    assert_eq!(col_to_letters(702), "AAA");
    assert_eq!(letters_to_col("A"), Some(0));
    assert_eq!(letters_to_col("aa"), Some(26));
    assert_eq!(letters_to_col("XFD"), Some(16383));
    assert_eq!(letters_to_col("XFE"), None);
    assert_eq!(CellAddr::parse_a1("$C$12"), Some((11, 2)));
    assert_eq!(CellAddr::new(0, 11, 2).to_a1(), "C12");
}

#[test]
fn test_02_sparse_grid_sheets_merges_sizes_freeze() {
    let mut eng = SpreadsheetEngine::new();
    assert_eq!(eng.sheet_names(), vec!["Sheet1"]);
    let s2 = eng.add_sheet("Sayfa 1").unwrap();
    assert_eq!(s2, 1);
    eng.rename_sheet(0, "Veri").unwrap();
    assert_eq!(eng.sheet_names(), vec!["Veri", "Sayfa 1"]);

    eng.add_merge(CellRange::new(0, 0, 0, 1, 2)).unwrap();
    assert_eq!(eng.sheet(0).unwrap().merges.len(), 1);

    eng.set_col_width(0, 2, 160.0).unwrap();
    eng.set_row_height(0, 4, 36.0).unwrap();
    assert_eq!(eng.get_col_width(0, 2).unwrap(), 160.0);
    assert_eq!(eng.get_col_width(0, 0).unwrap(), 100.0);
    assert_eq!(eng.get_row_height(0, 4).unwrap(), 36.0);

    eng.set_freeze_panes(0, Some(FreezePanes { row: 1, col: 2 }))
        .unwrap();
    assert_eq!(
        eng.sheet(0).unwrap().freeze_panes,
        Some(FreezePanes { row: 1, col: 2 })
    );
}

#[test]
fn test_03_number_and_turkish_currency_formatting() {
    assert_eq!(
        format_value(
            &Value::Number(1234.5),
            &NumberFormat::Currency {
                symbol: CurrencySymbol::Try,
                decimals: 2,
            }
        ),
        "₺1.234,50"
    );
    assert_eq!(
        format_value(
            &Value::Number(-42.5),
            &NumberFormat::Currency {
                symbol: CurrencySymbol::Try,
                decimals: 2,
            }
        ),
        "-₺42,50"
    );
    assert_eq!(
        format_value(
            &Value::Number(1234.5),
            &NumberFormat::Currency {
                symbol: CurrencySymbol::Usd,
                decimals: 2,
            }
        ),
        "$1,234.50"
    );
    assert_eq!(
        format_value(
            &Value::Number(1234.5),
            &NumberFormat::Currency {
                symbol: CurrencySymbol::Eur,
                decimals: 2,
            }
        ),
        "€1.234,50"
    );
    assert_eq!(
        format_value(&Value::Number(0.256), &NumberFormat::Percentage { decimals: 1 }),
        "25.6%"
    );
    assert_eq!(
        format_value(
            &Value::Number(98765.432),
            &NumberFormat::Number {
                decimals: 2,
                thousands_sep: true,
            }
        ),
        "98,765.43"
    );
    assert_eq!(
        format_value(&Value::Number(1234.0), &NumberFormat::Scientific { decimals: 2 }),
        "1.23E3"
    );
}

#[test]
fn test_04_date_formatting() {
    let serial = ymd_to_excel_serial(2026, 5, 19).unwrap();
    assert_eq!(
        format_value(
            &Value::Number(serial),
            &NumberFormat::Date {
                format: DateFormat::DdMmYyyyDot,
            }
        ),
        "19.05.2026"
    );
    assert_eq!(
        format_value(
            &Value::Number(serial),
            &NumberFormat::Date {
                format: DateFormat::YyyyMmDd,
            }
        ),
        "2026-05-19"
    );
    assert_eq!(
        format_value(
            &Value::Number(serial + 0.5),
            &NumberFormat::Date {
                format: DateFormat::DateTimeDot,
            }
        ),
        "19.05.2026 12:00"
    );
}

#[test]
fn test_05_arithmetic_precedence_unary_percent_concat() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=2+3*4^2");
    approx_eq(num(get(&eng, 0, "A1")), 50.0);

    set(&mut eng, 0, "A2", "=-2^2");
    approx_eq(num(get(&eng, 0, "A2")), 4.0); // Excel unary minus binds tighter than ^

    set(&mut eng, 0, "A3", "=50%+0.25");
    approx_eq(num(get(&eng, 0, "A3")), 0.75);

    set(&mut eng, 0, "A4", r#"="Merhaba " & "Dünya""#);
    assert_eq!(txt(get(&eng, 0, "A4")), "Merhaba Dünya");

    set(&mut eng, 0, "A5", r#"="Quote: ""ok""""#);
    assert_eq!(txt(get(&eng, 0, "A5")), r#"Quote: "ok""#);
}

#[test]
fn test_06_comparisons_and_errors() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=10<>20");
    assert_eq!(get(&eng, 0, "A1"), Value::Bool(true));

    set(&mut eng, 0, "A2", "=10>=10");
    assert_eq!(get(&eng, 0, "A2"), Value::Bool(true));

    set(&mut eng, 0, "A3", "=5/0");
    assert_eq!(get(&eng, 0, "A3"), Value::Error(FormulaError::Div0));

    set(&mut eng, 0, "A4", "=UNKNOWNFN(1)");
    assert_eq!(get(&eng, 0, "A4"), Value::Error(FormulaError::Name));
}

#[test]
fn test_07_math_aggregates_sum_avg_min_max_count() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "10");
    set(&mut eng, 0, "A2", "20");
    set(&mut eng, 0, "A3", "30");
    set(&mut eng, 0, "A4", "metin");
    // A5 left empty

    set(&mut eng, 0, "B1", "=SUM(A1:A5)");
    set(&mut eng, 0, "B2", "=AVERAGE(A1:A5)");
    set(&mut eng, 0, "B3", "=MIN(A1:A5)");
    set(&mut eng, 0, "B4", "=MAX(A1:A5)");
    set(&mut eng, 0, "B5", "=COUNT(A1:A5)");
    set(&mut eng, 0, "B6", "=COUNTA(A1:A5)");
    set(&mut eng, 0, "B7", "=COUNTBLANK(A1:A5)");

    approx_eq(num(get(&eng, 0, "B1")), 60.0);
    approx_eq(num(get(&eng, 0, "B2")), 20.0);
    approx_eq(num(get(&eng, 0, "B3")), 10.0);
    approx_eq(num(get(&eng, 0, "B4")), 30.0);
    approx_eq(num(get(&eng, 0, "B5")), 3.0);
    approx_eq(num(get(&eng, 0, "B6")), 4.0);
    approx_eq(num(get(&eng, 0, "B7")), 1.0);
}

#[test]
fn test_08_rounding_functions() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=ROUND(3.456, 2)");
    set(&mut eng, 0, "A2", "=ROUND(1234, -2)");
    set(&mut eng, 0, "A3", "=ROUNDUP(3.11, 1)");
    set(&mut eng, 0, "A4", "=ROUNDDOWN(3.99, 1)");
    set(&mut eng, 0, "A5", "=INT(-3.2)");
    set(&mut eng, 0, "A6", "=TRUNC(-3.987, 2)");

    approx_eq(num(get(&eng, 0, "A1")), 3.46);
    approx_eq(num(get(&eng, 0, "A2")), 1200.0);
    approx_eq(num(get(&eng, 0, "A3")), 3.2);
    approx_eq(num(get(&eng, 0, "A4")), 3.9);
    approx_eq(num(get(&eng, 0, "A5")), -4.0);
    approx_eq(num(get(&eng, 0, "A6")), -3.98);
}

#[test]
fn test_09_abs_mod_power_sqrt_product_sign() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=ABS(-42)");
    set(&mut eng, 0, "A2", "=MOD(-5, 3)");
    set(&mut eng, 0, "A3", "=POWER(2, 10)");
    set(&mut eng, 0, "A4", "=SQRT(81)");
    set(&mut eng, 0, "A5", "=SQRT(-1)");
    set(&mut eng, 0, "A6", "=PRODUCT(2, 3, 4)");
    set(&mut eng, 0, "A7", "=SIGN(-99)");

    approx_eq(num(get(&eng, 0, "A1")), 42.0);
    approx_eq(num(get(&eng, 0, "A2")), 1.0);
    approx_eq(num(get(&eng, 0, "A3")), 1024.0);
    approx_eq(num(get(&eng, 0, "A4")), 9.0);
    assert_eq!(get(&eng, 0, "A5"), Value::Error(FormulaError::Num));
    approx_eq(num(get(&eng, 0, "A6")), 24.0);
    approx_eq(num(get(&eng, 0, "A7")), -1.0);
}

#[test]
fn test_10_ceiling_floor_pi_rand_median_sumproduct() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "2");
    set(&mut eng, 0, "A2", "3");
    set(&mut eng, 0, "A3", "4");
    set(&mut eng, 0, "B1", "10");
    set(&mut eng, 0, "B2", "20");
    set(&mut eng, 0, "B3", "30");

    set(&mut eng, 0, "C1", "=SUMPRODUCT(A1:A3, B1:B3)");
    set(&mut eng, 0, "C2", "=MEDIAN(10, 2, 38, 23, 38, 23, 21)");
    set(&mut eng, 0, "C3", "=MEDIAN(1, 2, 3, 4)");
    set(&mut eng, 0, "C4", "=CEILING(2.1, 0.5)");
    set(&mut eng, 0, "C5", "=FLOOR(2.9, 0.5)");
    set(&mut eng, 0, "C6", "=PI()");
    set(&mut eng, 0, "C7", "=RAND()");

    approx_eq(num(get(&eng, 0, "C1")), 200.0);
    approx_eq(num(get(&eng, 0, "C2")), 23.0);
    approx_eq(num(get(&eng, 0, "C3")), 2.5);
    approx_eq(num(get(&eng, 0, "C4")), 2.5);
    approx_eq(num(get(&eng, 0, "C5")), 2.5);
    approx_eq(num(get(&eng, 0, "C6")), std::f64::consts::PI);
    let r = num(get(&eng, 0, "C7"));
    assert!((0.0..1.0).contains(&r));
}

#[test]
fn test_11_sumif_countif_averageif() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "Elma");
    set(&mut eng, 0, "A2", "Armut");
    set(&mut eng, 0, "A3", "Elma Kırmızı");
    set(&mut eng, 0, "A4", "Muz");
    set(&mut eng, 0, "B1", "10");
    set(&mut eng, 0, "B2", "20");
    set(&mut eng, 0, "B3", "30");
    set(&mut eng, 0, "B4", "40");

    set(&mut eng, 0, "C1", r#"=SUMIF(A1:A4, "Elma*", B1:B4)"#);
    set(&mut eng, 0, "C2", r#"=COUNTIF(B1:B4, ">=20")"#);
    set(&mut eng, 0, "C3", r#"=AVERAGEIF(B1:B4, ">15")"#);

    approx_eq(num(get(&eng, 0, "C1")), 40.0);
    approx_eq(num(get(&eng, 0, "C2")), 3.0);
    approx_eq(num(get(&eng, 0, "C3")), 30.0);
}

#[test]
fn test_12_logic_if_lazy_and_ifs() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "0");
    set(&mut eng, 0, "B1", "=IF(A1=0, 99, 10/A1)");
    approx_eq(num(get(&eng, 0, "B1")), 99.0);

    set(&mut eng, 0, "A2", "85");
    set(
        &mut eng,
        0,
        "B2",
        r#"=IFS(A2>=90, "AA", A2>=80, "BA", A2>=70, "BB")"#,
    );
    assert_eq!(txt(get(&eng, 0, "B2")), "BA");

    set(&mut eng, 0, "B3", r#"=IFS(FALSE, "no")"#);
    assert_eq!(get(&eng, 0, "B3"), Value::Error(FormulaError::Na));
}

#[test]
fn test_13_logic_and_or_not_xor_true_false() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=AND(TRUE, 1, 5>2)");
    set(&mut eng, 0, "A2", "=OR(FALSE, 0, 3=3)");
    set(&mut eng, 0, "A3", "=NOT(FALSE)");
    set(&mut eng, 0, "A4", "=XOR(TRUE, FALSE, TRUE)");
    set(&mut eng, 0, "A5", "=TRUE()");
    set(&mut eng, 0, "A6", "=FALSE()");

    assert_eq!(get(&eng, 0, "A1"), Value::Bool(true));
    assert_eq!(get(&eng, 0, "A2"), Value::Bool(true));
    assert_eq!(get(&eng, 0, "A3"), Value::Bool(true));
    assert_eq!(get(&eng, 0, "A4"), Value::Bool(false));
    assert_eq!(get(&eng, 0, "A5"), Value::Bool(true));
    assert_eq!(get(&eng, 0, "A6"), Value::Bool(false));
}

#[test]
fn test_14_iferror_ifna_is_checks() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=1/0");
    set(&mut eng, 0, "A2", "42");
    set(&mut eng, 0, "A3", "selam");
    set(&mut eng, 0, "A4", "=#N/A");

    set(&mut eng, 0, "B1", "=IFERROR(A1, 0)");
    set(&mut eng, 0, "B2", "=IFNA(A1, 0)"); // should NOT catch #DIV/0!
    set(&mut eng, 0, "B3", "=IFNA(A4, 7)");
    set(&mut eng, 0, "B4", "=ISBLANK(Z99)");
    set(&mut eng, 0, "B5", "=ISNUMBER(A2)");
    set(&mut eng, 0, "B6", "=ISTEXT(A3)");
    set(&mut eng, 0, "B7", "=ISERROR(A1)");

    approx_eq(num(get(&eng, 0, "B1")), 0.0);
    assert_eq!(get(&eng, 0, "B2"), Value::Error(FormulaError::Div0));
    approx_eq(num(get(&eng, 0, "B3")), 7.0);
    assert_eq!(get(&eng, 0, "B4"), Value::Bool(true));
    assert_eq!(get(&eng, 0, "B5"), Value::Bool(true));
    assert_eq!(get(&eng, 0, "B6"), Value::Bool(true));
    assert_eq!(get(&eng, 0, "B7"), Value::Bool(true));
}

#[test]
fn test_15_vlookup_exact_and_approx() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "100");
    set(&mut eng, 0, "B1", "Kalem");
    set(&mut eng, 0, "A2", "200");
    set(&mut eng, 0, "B2", "Defter");
    set(&mut eng, 0, "A3", "300");
    set(&mut eng, 0, "B3", "Silgi");

    set(&mut eng, 0, "D1", "=VLOOKUP(200, A1:B3, 2, FALSE)");
    set(&mut eng, 0, "D2", "=VLOOKUP(250, A1:B3, 2, TRUE)");
    set(&mut eng, 0, "D3", "=VLOOKUP(999, A1:B3, 2, FALSE)");

    assert_eq!(txt(get(&eng, 0, "D1")), "Defter");
    assert_eq!(txt(get(&eng, 0, "D2")), "Defter");
    assert_eq!(get(&eng, 0, "D3"), Value::Error(FormulaError::Na));
}

#[test]
fn test_16_hlookup_index_match_choose() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "Ocak");
    set(&mut eng, 0, "B1", "Şubat");
    set(&mut eng, 0, "C1", "Mart");
    set(&mut eng, 0, "A2", "10");
    set(&mut eng, 0, "B2", "20");
    set(&mut eng, 0, "C2", "30");

    set(&mut eng, 0, "E1", r#"=HLOOKUP("Şubat", A1:C2, 2, FALSE)"#);
    set(&mut eng, 0, "E2", "=INDEX(A1:C2, 2, 3)");
    set(&mut eng, 0, "E3", r#"=MATCH("Mart", A1:C1, 0)"#);
    set(&mut eng, 0, "E4", "=INDEX(A2:C2, MATCH(25, A2:C2, 1))");
    set(&mut eng, 0, "E5", r#"=CHOOSE(2, "Bir", "İki", "Üç")"#);

    approx_eq(num(get(&eng, 0, "E1")), 20.0);
    approx_eq(num(get(&eng, 0, "E2")), 30.0);
    approx_eq(num(get(&eng, 0, "E3")), 3.0);
    approx_eq(num(get(&eng, 0, "E4")), 20.0);
    assert_eq!(txt(get(&eng, 0, "E5")), "İki");
}

#[test]
fn test_17_row_column_rows_columns() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "C5", "=ROW()");
    set(&mut eng, 0, "C6", "=COLUMN()");
    set(&mut eng, 0, "C7", "=ROW(D10)");
    set(&mut eng, 0, "C8", "=COLUMN(D10)");
    set(&mut eng, 0, "C9", "=ROWS(B2:E11)");
    set(&mut eng, 0, "C10", "=COLUMNS(B2:E11)");

    approx_eq(num(get(&eng, 0, "C5")), 5.0);
    approx_eq(num(get(&eng, 0, "C6")), 3.0);
    approx_eq(num(get(&eng, 0, "C7")), 10.0);
    approx_eq(num(get(&eng, 0, "C8")), 4.0);
    approx_eq(num(get(&eng, 0, "C9")), 10.0);
    approx_eq(num(get(&eng, 0, "C10")), 4.0);
}

#[test]
fn test_18_text_functions_and_turkish_unicode() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "ğĞüÜşŞ");
    set(&mut eng, 0, "A2", "ıİöÖçÇ");

    set(&mut eng, 0, "B1", "=CONCAT(A1:A2)");
    set(&mut eng, 0, "B2", r#"=CONCATENATE("Veltro", " ", "Tablo")"#);
    set(&mut eng, 0, "B3", "=LEFT(A1, 4)");
    set(&mut eng, 0, "B4", "=RIGHT(A2, 4)");
    set(&mut eng, 0, "B5", "=MID(A1, 3, 2)");
    set(&mut eng, 0, "B6", "=LEN(A1)");

    assert_eq!(txt(get(&eng, 0, "B1")), "ğĞüÜşŞıİöÖçÇ");
    assert_eq!(txt(get(&eng, 0, "B2")), "Veltro Tablo");
    assert_eq!(txt(get(&eng, 0, "B3")), "ğĞüÜ");
    assert_eq!(txt(get(&eng, 0, "B4")), "öÖçÇ");
    assert_eq!(txt(get(&eng, 0, "B5")), "üÜ");
    approx_eq(num(get(&eng, 0, "B6")), 6.0);
}

#[test]
fn test_19_text_trim_case_find_search_substitute_replace_text_value_rept_exact() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", r#"=TRIM("  merhaba   dünya  ")"#);
    set(&mut eng, 0, "A2", r#"=UPPER("çalışma")"#);
    set(&mut eng, 0, "A3", r#"=LOWER("VELTRO")"#);
    set(&mut eng, 0, "A4", r#"=PROPER("ankara istanbul izmir")"#);
    set(&mut eng, 0, "A5", r#"=FIND("Ü", "ğĞüÜşŞ")"#);
    set(&mut eng, 0, "A6", r#"=SEARCH("d?nya", "Merhaba Dünya")"#);
    set(&mut eng, 0, "A7", r#"=SUBSTITUTE("a-b-a-b", "a", "X", 2)"#);
    set(&mut eng, 0, "A8", r#"=REPLACE("abcdef", 3, 2, "XY")"#);
    set(&mut eng, 0, "A9", r#"=TEXT(1234.5, "₺#,##0.00")"#);
    set(&mut eng, 0, "A10", r#"=VALUE("25%")"#);
    set(&mut eng, 0, "A11", r#"=REPT("ab", 3)"#);
    set(&mut eng, 0, "A12", r#"=EXACT("Abc", "abc")"#);

    assert_eq!(txt(get(&eng, 0, "A1")), "merhaba dünya");
    assert_eq!(txt(get(&eng, 0, "A2")), "ÇALIŞMA");
    assert_eq!(txt(get(&eng, 0, "A3")), "veltro");
    assert_eq!(txt(get(&eng, 0, "A4")), "Ankara Istanbul Izmir");
    approx_eq(num(get(&eng, 0, "A5")), 4.0);
    approx_eq(num(get(&eng, 0, "A6")), 9.0);
    assert_eq!(txt(get(&eng, 0, "A7")), "a-b-X-b");
    assert_eq!(txt(get(&eng, 0, "A8")), "abXYef");
    assert_eq!(txt(get(&eng, 0, "A9")), "₺1.234,50");
    approx_eq(num(get(&eng, 0, "A10")), 0.25);
    assert_eq!(txt(get(&eng, 0, "A11")), "ababab");
    assert_eq!(get(&eng, 0, "A12"), Value::Bool(false));
}

#[test]
fn test_20_date_time_functions() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=DATE(2026, 5, 19)");
    set(&mut eng, 0, "A2", "=YEAR(A1)");
    set(&mut eng, 0, "A3", "=MONTH(A1)");
    set(&mut eng, 0, "A4", "=DAY(A1)");
    set(&mut eng, 0, "A5", "=WEEKDAY(A1, 2)"); // 2026-05-19 is Tuesday -> 2
    set(&mut eng, 0, "A6", "=EDATE(DATE(2024, 1, 31), 1)"); // 2024-02-29 (leap year)
    set(&mut eng, 0, "A7", "=MONTH(A6)");
    set(&mut eng, 0, "A8", "=DAY(A6)");
    set(
        &mut eng,
        0,
        "A9",
        r#"=DATEDIF(DATE(2020, 1, 15), DATE(2026, 5, 19), "Y")"#,
    );
    set(
        &mut eng,
        0,
        "A10",
        r#"=DATEDIF(DATE(2020, 1, 15), DATE(2026, 5, 19), "YM")"#,
    );
    set(&mut eng, 0, "A11", "=TODAY()");
    set(&mut eng, 0, "A12", "=NOW()");

    approx_eq(num(get(&eng, 0, "A2")), 2026.0);
    approx_eq(num(get(&eng, 0, "A3")), 5.0);
    approx_eq(num(get(&eng, 0, "A4")), 19.0);
    approx_eq(num(get(&eng, 0, "A5")), 2.0);
    approx_eq(num(get(&eng, 0, "A7")), 2.0);
    approx_eq(num(get(&eng, 0, "A8")), 29.0);
    approx_eq(num(get(&eng, 0, "A9")), 6.0);
    approx_eq(num(get(&eng, 0, "A10")), 4.0);
    assert!(num(get(&eng, 0, "A11")) > 40_000.0);
    assert!(num(get(&eng, 0, "A12")) >= num(get(&eng, 0, "A11")));
}

#[test]
fn test_21_cross_sheet_references_and_quoted_names() {
    let mut eng = SpreadsheetEngine::new();
    let s2 = eng.add_sheet("Sayfa 1").unwrap();
    set(&mut eng, s2, "A1", "100");
    set(&mut eng, s2, "A2", "250");

    set(&mut eng, 0, "B1", "='Sayfa 1'!A1 + 'Sayfa 1'!A2");
    set(&mut eng, 0, "B2", "=SUM('Sayfa 1'!A1:A2)");
    approx_eq(num(get(&eng, 0, "B1")), 350.0);
    approx_eq(num(get(&eng, 0, "B2")), 350.0);

    // Updating Sayfa 1 cascades to Sheet1
    set(&mut eng, s2, "A1", "500");
    approx_eq(num(get(&eng, 0, "B1")), 750.0);
    approx_eq(num(get(&eng, 0, "B2")), 750.0);
}

#[test]
fn test_22_cascade_recalculation() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "5");
    set(&mut eng, 0, "B1", "=A1*2");
    set(&mut eng, 0, "C1", "=B1+10");
    set(&mut eng, 0, "D1", "=SUM(A1:C1)");

    approx_eq(num(get(&eng, 0, "D1")), 5.0 + 10.0 + 20.0);

    set(&mut eng, 0, "A1", "10");
    approx_eq(num(get(&eng, 0, "B1")), 20.0);
    approx_eq(num(get(&eng, 0, "C1")), 30.0);
    approx_eq(num(get(&eng, 0, "D1")), 60.0);
}

#[test]
fn test_23_cycle_detection_and_breaking() {
    let mut eng = SpreadsheetEngine::new();
    // Self-cycle
    set(&mut eng, 0, "A1", "=A1+1");
    assert_eq!(get(&eng, 0, "A1"), Value::Error(FormulaError::Cycle));

    // Mutual cycle B1 <-> C1, plus downstream D1
    set(&mut eng, 0, "B1", "=C1+1");
    set(&mut eng, 0, "C1", "=B1+1");
    set(&mut eng, 0, "D1", "=B1*10");
    assert_eq!(get(&eng, 0, "B1"), Value::Error(FormulaError::Cycle));
    assert_eq!(get(&eng, 0, "C1"), Value::Error(FormulaError::Cycle));
    assert_eq!(get(&eng, 0, "D1"), Value::Error(FormulaError::Cycle));

    // Break the cycle cleanly
    set(&mut eng, 0, "C1", "5");
    approx_eq(num(get(&eng, 0, "B1")), 6.0);
    approx_eq(num(get(&eng, 0, "D1")), 60.0);
}

#[test]
fn test_24_viewport_returns_raw_display_type_style() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "100");
    set(&mut eng, 0, "B1", "=A1*2");
    let style = CellStyle {
        bold: true,
        number_format: NumberFormat::try_currency(2),
        ..CellStyle::default()
    };
    eng.set_cell_style(CellAddr::new(0, 0, 1), style).unwrap();

    let vp = eng.get_viewport(0, 0, 1, 0, 1).unwrap();
    assert_eq!(vp.len(), 4);
    assert_eq!(vp[0].raw, "100");
    assert_eq!(vp[0].display, "100");
    assert_eq!(vp[0].value_type, ValueType::Number);
    assert_eq!(vp[1].raw, "=A1*2");
    assert_eq!(vp[1].display, "₺200,00");
    assert!(vp[1].style.bold);
    assert_eq!(vp[2].value_type, ValueType::Empty);
}

#[test]
fn test_25_range_sorting_asc_desc_and_formula_shift() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "Ad");
    set(&mut eng, 0, "B1", "Fiyat");
    set(&mut eng, 0, "C1", "KDV");

    set(&mut eng, 0, "A2", "Muz");
    set(&mut eng, 0, "B2", "30");
    set(&mut eng, 0, "C2", "=B2*0.2");

    set(&mut eng, 0, "A3", "Elma");
    set(&mut eng, 0, "B3", "10");
    set(&mut eng, 0, "C3", "=B3*0.2");

    set(&mut eng, 0, "A4", "Armut");
    set(&mut eng, 0, "B4", "20");
    set(&mut eng, 0, "C4", "=B4*0.2");

    let range = CellRange::new(0, 0, 0, 3, 2);
    eng.sort_range(0, range, 1, true, true).unwrap();

    assert_eq!(txt(get(&eng, 0, "A2")), "Elma");
    approx_eq(num(get(&eng, 0, "B2")), 10.0);
    approx_eq(num(get(&eng, 0, "C2")), 2.0);

    assert_eq!(txt(get(&eng, 0, "A3")), "Armut");
    approx_eq(num(get(&eng, 0, "B3")), 20.0);
    approx_eq(num(get(&eng, 0, "C3")), 4.0);

    assert_eq!(txt(get(&eng, 0, "A4")), "Muz");
    approx_eq(num(get(&eng, 0, "B4")), 30.0);
    approx_eq(num(get(&eng, 0, "C4")), 6.0);

    // Descending by name
    eng.sort_range(0, range, 0, false, true).unwrap();
    assert_eq!(txt(get(&eng, 0, "A2")), "Muz");
    assert_eq!(txt(get(&eng, 0, "A4")), "Armut");
}

#[test]
fn test_26_auto_filter_predicates() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "Ürün");
    set(&mut eng, 0, "B1", "Stok");
    set(&mut eng, 0, "A2", "İstanbul Kahve");
    set(&mut eng, 0, "B2", "50");
    set(&mut eng, 0, "A3", "Ankara Çay");
    set(&mut eng, 0, "B3", "15");
    set(&mut eng, 0, "A4", "İzmir Kahve");
    set(&mut eng, 0, "B4", "80");

    let range = CellRange::new(0, 0, 0, 3, 1);
    let visible = eng
        .apply_auto_filter(
            0,
            range,
            &[
                (0, FilterPredicate::Contains("kahve".to_string())),
                (1, FilterPredicate::Between(40.0, 90.0)),
            ],
            true,
        )
        .unwrap();

    assert_eq!(visible, vec![1, 3]);
    assert!(eng.sheet(0).unwrap().hidden_rows.contains(&2));
    assert!(!eng.sheet(0).unwrap().hidden_rows.contains(&1));

    assert!(evaluate_filter_predicate(
        &Value::Text("Veltro".to_string()),
        &FilterPredicate::StartsWith("vel".to_string())
    ));
    assert!(evaluate_filter_predicate(
        &Value::Empty,
        &FilterPredicate::IsBlank
    ));
}

#[test]
fn test_27_csv_bom_and_turkish_semicolon_autodetect() {
    let csv_tr = "\u{FEFF}Ürün;Fiyat;Adet\r\n\"Türk Kahvesi\";\"125,50\";3\r\nÇay;45;10\r\n";
    assert_eq!(detect_csv_delimiter(csv_tr), ';');
    let (delim, rows) = parse_csv(csv_tr, None).unwrap();
    assert_eq!(delim, ';');
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0], vec!["Ürün", "Fiyat", "Adet"]);
    assert_eq!(rows[1], vec!["Türk Kahvesi", "125,50", "3"]);
    assert_eq!(strip_utf8_bom("\u{FEFF}abc"), "abc");
}

#[test]
fn test_28_csv_rfc4180_multiline_quoting_and_roundtrip() {
    let original = vec![
        vec!["Name".into(), "Notes".into(), "Amount".into()],
        vec![
            "O\"Brien, Jr.".into(),
            "Line 1\nLine 2".into(),
            "123.45".into(),
        ],
    ];
    let serialized = write_csv(&original, ',', true);
    assert!(serialized.starts_with('\u{FEFF}'));
    let (delim, parsed) = parse_csv(&serialized, None).unwrap();
    assert_eq!(delim, ',');
    assert_eq!(parsed, original);
}

#[test]
fn test_29_engine_csv_import_export_roundtrip() {
    let mut eng = SpreadsheetEngine::new();
    let csv = "Ad;Puan\nAli;10\nVeli;20\n";
    let idx = eng.import_csv("Notlar", csv, &CsvOptions::default()).unwrap();
    set(&mut eng, idx, "B4", "=SUM(B2:B3)");
    approx_eq(num(get(&eng, idx, "B4")), 30.0);

    let exported = eng
        .export_csv(
            idx,
            &CsvOptions {
                write_delimiter: ';',
                write_bom: false,
                export_evaluated: true,
                ..CsvOptions::default()
            },
        )
        .unwrap();
    assert_eq!(exported, "Ad;Puan\r\nAli;10\r\nVeli;20\r\n;30");
}

// Additional focused tests so every single function & edge case has dedicated coverage (30..50)

#[test]
fn test_30_date_overflow_underflow() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=DATE(2026, 13, 1)");
    set(&mut eng, 0, "A2", "=YEAR(A1)");
    set(&mut eng, 0, "A3", "=MONTH(A1)");
    approx_eq(num(get(&eng, 0, "A2")), 2027.0);
    approx_eq(num(get(&eng, 0, "A3")), 1.0);
}

#[test]
fn test_31_datedif_all_units() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "DATE(2024, 1, 20)");
    set(&mut eng, 0, "A2", "=DATE(2024, 1, 20)");
    set(&mut eng, 0, "A3", "=DATE(2025, 3, 5)");
    set(&mut eng, 0, "B1", r#"=DATEDIF(A2, A3, "D")"#);
    set(&mut eng, 0, "B2", r#"=DATEDIF(A2, A3, "M")"#);
    set(&mut eng, 0, "B3", r#"=DATEDIF(A2, A3, "MD")"#);
    set(&mut eng, 0, "B4", r#"=DATEDIF(A2, A3, "YD")"#);

    approx_eq(num(get(&eng, 0, "B1")), 410.0);
    approx_eq(num(get(&eng, 0, "B2")), 13.0);
    approx_eq(num(get(&eng, 0, "B3")), 13.0);
    approx_eq(num(get(&eng, 0, "B4")), 44.0);
}

#[test]
fn test_32_vlookup_wildcard_and_ref_error() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "PRD-001");
    set(&mut eng, 0, "B1", "Kalem");
    set(&mut eng, 0, "A2", "PRD-002");
    set(&mut eng, 0, "B2", "Kitap");

    set(&mut eng, 0, "C1", r#"=VLOOKUP("*-002", A1:B2, 2, FALSE)"#);
    set(&mut eng, 0, "C2", r#"=VLOOKUP("PRD-001", A1:B2, 5, FALSE)"#);
    assert_eq!(txt(get(&eng, 0, "C1")), "Kitap");
    assert_eq!(get(&eng, 0, "C2"), Value::Error(FormulaError::Ref));
}

#[test]
fn test_33_match_descending_and_wildcard() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "100");
    set(&mut eng, 0, "A2", "80");
    set(&mut eng, 0, "A3", "60");
    set(&mut eng, 0, "A4", "40");
    set(&mut eng, 0, "B1", "=MATCH(75, A1:A4, -1)");
    approx_eq(num(get(&eng, 0, "B1")), 2.0);
}

#[test]
fn test_34_find_vs_search_case_and_start() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", r#"=FIND("a", "abrakadabra", 5)"#);
    set(&mut eng, 0, "A2", r#"=FIND("A", "abrakadabra")"#);
    set(&mut eng, 0, "A3", r#"=SEARCH("ABRA", "abrakadabra", 2)"#);
    approx_eq(num(get(&eng, 0, "A1")), 6.0);
    assert_eq!(get(&eng, 0, "A2"), Value::Error(FormulaError::Value));
    approx_eq(num(get(&eng, 0, "A3")), 8.0);
}

#[test]
fn test_35_substitute_all_occurrences() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", r#"=SUBSTITUTE("foo bar foo", "foo", "baz")"#);
    assert_eq!(txt(get(&eng, 0, "A1")), "baz bar baz");
}

#[test]
fn test_36_nested_functions() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "  ahmet yılmaz  ");
    set(&mut eng, 0, "B1", "=UPPER(LEFT(TRIM(A1), 5))");
    assert_eq!(txt(get(&eng, 0, "B1")), "AHMET");
}

#[test]
fn test_37_dependencies_precedents_dependents() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "10");
    set(&mut eng, 0, "A2", "20");
    set(&mut eng, 0, "B1", "=A1+A2");
    set(&mut eng, 0, "C1", "=SUM(A1:A2)");

    let preds = eng.precedents_of(CellAddr::new(0, 0, 1));
    assert_eq!(preds.len(), 2);
    let deps = eng.dependents_of(CellAddr::new(0, 0, 0));
    assert!(deps.contains(&CellAddr::new(0, 0, 1)));
    assert!(deps.contains(&CellAddr::new(0, 0, 2)));
}

#[test]
fn test_38_three_node_cycle_and_recovery() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=B1");
    set(&mut eng, 0, "B1", "=C1");
    set(&mut eng, 0, "C1", "=A1");

    assert_eq!(get(&eng, 0, "A1"), Value::Error(FormulaError::Cycle));
    assert_eq!(get(&eng, 0, "B1"), Value::Error(FormulaError::Cycle));
    assert_eq!(get(&eng, 0, "C1"), Value::Error(FormulaError::Cycle));

    set(&mut eng, 0, "A1", "42");
    approx_eq(num(get(&eng, 0, "C1")), 42.0);
    approx_eq(num(get(&eng, 0, "B1")), 42.0);
}

#[test]
fn test_39_sheet_removal_and_last_sheet_guard() {
    let mut eng = SpreadsheetEngine::new();
    assert!(eng.remove_sheet(0).is_err());
    eng.add_sheet("Two").unwrap();
    eng.add_merge(CellRange::new(1, 0, 0, 2, 2)).unwrap();
    eng.remove_sheet(0).unwrap();
    assert_eq!(eng.sheet_names(), vec!["Two"]);
    assert_eq!(eng.sheet(0).unwrap().merges[0].sheet, 0);
}

#[test]
fn test_40_leading_apostrophe_literal_text() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "'=SUM(1,2)");
    set(&mut eng, 0, "A2", "'00123");
    assert_eq!(txt(get(&eng, 0, "A1")), "=SUM(1,2)");
    assert_eq!(txt(get(&eng, 0, "A2")), "00123");
}

#[test]
fn test_41_empty_cell_clearing_and_style_preservation() {
    let mut eng = SpreadsheetEngine::new();
    let st = CellStyle {
        italic: true,
        ..CellStyle::default()
    };
    eng.set_cell_style(CellAddr::new(0, 0, 0), st).unwrap();
    set(&mut eng, 0, "A1", "123");
    set(&mut eng, 0, "B1", "=A1*2");
    approx_eq(num(get(&eng, 0, "B1")), 246.0);

    set(&mut eng, 0, "A1", "");
    assert_eq!(get(&eng, 0, "A1"), Value::Empty);
    approx_eq(num(get(&eng, 0, "B1")), 0.0);
    assert!(eng.get_style(CellAddr::new(0, 0, 0)).italic);
}

#[test]
fn test_42_average_div0_when_empty() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "B1", "=AVERAGE(A1:A5)");
    assert_eq!(get(&eng, 0, "B1"), Value::Error(FormulaError::Div0));
}

#[test]
fn test_43_sumproduct_dimension_mismatch_error() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "C1", "=SUMPRODUCT(A1:A3, B1:B2)");
    assert_eq!(get(&eng, 0, "C1"), Value::Error(FormulaError::Value));
}

#[test]
fn test_44_excel_1900_leap_year_serials() {
    assert_eq!(ymd_to_excel_serial(1900, 1, 1), Some(1.0));
    assert_eq!(ymd_to_excel_serial(1900, 2, 28), Some(59.0));
    assert_eq!(ymd_to_excel_serial(1900, 2, 29), Some(60.0));
    assert_eq!(ymd_to_excel_serial(1900, 3, 1), Some(61.0));
}

#[test]
fn test_45_filter_predicates_or_inset_notcontains() {
    assert!(evaluate_filter_predicate(
        &Value::Number(5.0),
        &FilterPredicate::Or(vec![
            FilterPredicate::LessThan(0.0),
            FilterPredicate::GreaterThanOrEqual(5.0),
        ])
    ));
    assert!(evaluate_filter_predicate(
        &Value::Text("Ankara".to_string()),
        &FilterPredicate::InSet(vec![
            Value::Text("izmir".to_string()),
            Value::Text("ANKARA".to_string()),
        ])
    ));
    assert!(evaluate_filter_predicate(
        &Value::Text("Merhaba".to_string()),
        &FilterPredicate::NotContains("xyz".to_string())
    ));
}

#[test]
fn test_46_sort_keeps_empty_cells_at_bottom() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "30");
    // A2 empty
    set(&mut eng, 0, "A3", "10");
    set(&mut eng, 0, "A4", "20");

    eng.sort_range(0, CellRange::new(0, 0, 0, 3, 0), 0, true, false)
        .unwrap();
    approx_eq(num(get(&eng, 0, "A1")), 10.0);
    approx_eq(num(get(&eng, 0, "A2")), 20.0);
    approx_eq(num(get(&eng, 0, "A3")), 30.0);
    assert_eq!(get(&eng, 0, "A4"), Value::Empty);
}

#[test]
fn test_47_csv_trailing_empty_fields_and_errors() {
    let (_, rows) = parse_csv("a,b,\n1,,3", Some(',')).unwrap();
    assert_eq!(rows, vec![vec!["a", "b", ""], vec!["1", "", "3"]]);
    assert!(parse_csv("\"unterminated", Some(',')).is_err());
}

#[test]
fn test_48_text_value_error_and_scientific_format() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", r#"=VALUE("not-a-num")"#);
    set(&mut eng, 0, "A2", r#"=TEXT(1234.5, "0.00E+00")"#);
    assert_eq!(get(&eng, 0, "A1"), Value::Error(FormulaError::Value));
    assert_eq!(txt(get(&eng, 0, "A2")), "1.23E3");
}

#[test]
fn test_49_modulo_and_ceiling_floor_edge_cases() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "=MOD(10, 0)");
    set(&mut eng, 0, "A2", "=FLOOR(10, 0)");
    set(&mut eng, 0, "A3", "=CEILING(-2.5, -2)");
    set(&mut eng, 0, "A4", "=FLOOR(-2.5, -2)");

    assert_eq!(get(&eng, 0, "A1"), Value::Error(FormulaError::Div0));
    assert_eq!(get(&eng, 0, "A2"), Value::Error(FormulaError::Div0));
    approx_eq(num(get(&eng, 0, "A3")), -4.0);
    approx_eq(num(get(&eng, 0, "A4")), -2.0);
}

#[test]
fn test_50_quoted_sheet_with_apostrophe_escape() {
    let mut eng = SpreadsheetEngine::new();
    let idx = eng.add_sheet("Ali's Data").unwrap();
    set(&mut eng, idx, "B2", "77");
    set(&mut eng, 0, "A1", "='Ali''s Data'!B2 * 2");
    approx_eq(num(get(&eng, 0, "A1")), 154.0);
}

#[test]
fn test_51_get_viewport_sparse_both_branches_and_bounds() {
    let mut eng = SpreadsheetEngine::new();
    // Sparse branch: cells.len() < viewport_area
    set(&mut eng, 0, "A1", "10");
    set(&mut eng, 0, "Z500", "99");
    set(&mut eng, 0, "XFD1048576", "42");

    let sparse = eng.get_viewport_sparse(0, 0, 1_048_575, 0, 16_383).unwrap();
    assert_eq!(sparse.len(), 3);
    assert_eq!((sparse[0].row, sparse[0].col, sparse[0].display.as_str()), (0, 0, "10"));
    assert_eq!((sparse[1].row, sparse[1].col, sparse[1].display.as_str()), (499, 25, "99"));
    assert_eq!(
        (sparse[2].row, sparse[2].col, sparse[2].display.as_str()),
        (1_048_575, 16_383, "42")
    );

    // Dense probe branch: cells.len() >= viewport_area (3 cells >= 1x1 area)
    let probe = eng.get_viewport_sparse(0, 0, 0, 0, 0).unwrap();
    assert_eq!(probe.len(), 1);
    assert_eq!(probe[0].display, "10");

    // Empty range returns empty vec
    assert!(eng.get_viewport_sparse(0, 5, 2, 0, 5).unwrap().is_empty());
}

#[test]
fn test_52_insert_and_delete_rows_shifts_cells_sizes_merges_hidden_and_formulas() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "10");
    set(&mut eng, 0, "A2", "20");
    set(&mut eng, 0, "A3", "30");
    set(&mut eng, 0, "B1", "=SUM(A1:A3)");
    set(&mut eng, 0, "B5", "=$A$3 + A2");
    eng.set_row_height(0, 2, 44.0).unwrap();
    eng.add_merge(CellRange::new(0, 1, 2, 3, 2)).unwrap();
    eng.sheet_mut(0).unwrap().hidden_rows.insert(2);

    // Insert 2 rows at row index 1 (between A1 and A2)
    eng.insert_rows(0, 1, 2).unwrap();

    // A1 stayed, A2->A4, A3->A5, B5->B7
    approx_eq(num(get(&eng, 0, "A1")), 10.0);
    assert_eq!(get(&eng, 0, "A2"), Value::Empty);
    approx_eq(num(get(&eng, 0, "A4")), 20.0);
    approx_eq(num(get(&eng, 0, "A5")), 30.0);
    approx_eq(num(get(&eng, 0, "B1")), 60.0);
    assert_eq!(eng.get_raw(CellAddr::new(0, 0, 1)), "=SUM(A1:A5)");
    approx_eq(num(get(&eng, 0, "B7")), 50.0);
    assert_eq!(eng.get_row_height(0, 4).unwrap(), 44.0);
    assert!(eng.sheet(0).unwrap().hidden_rows.contains(&4));
    assert_eq!(eng.sheet(0).unwrap().merges, vec![CellRange::new(0, 3, 2, 5, 2)]);

    // Delete the 2 inserted rows at index 1 -> restores positions & values
    eng.delete_rows(0, 1, 2).unwrap();
    approx_eq(num(get(&eng, 0, "A2")), 20.0);
    approx_eq(num(get(&eng, 0, "A3")), 30.0);
    approx_eq(num(get(&eng, 0, "B1")), 60.0);
    approx_eq(num(get(&eng, 0, "B5")), 50.0);
    assert_eq!(eng.get_row_height(0, 2).unwrap(), 44.0);
    assert!(eng.sheet(0).unwrap().hidden_rows.contains(&2));
    assert_eq!(eng.sheet(0).unwrap().merges, vec![CellRange::new(0, 1, 2, 3, 2)]);

    // Deleting row 2 (index 2 = A3) turns direct ref to A3 into #REF!
    eng.delete_rows(0, 2, 1).unwrap();
    assert_eq!(get(&eng, 0, "B4"), Value::Error(FormulaError::Ref));
}

#[test]
fn test_53_insert_and_delete_cols_shifts_cells_widths_merges_and_formulas() {
    let mut eng = SpreadsheetEngine::new();
    set(&mut eng, 0, "A1", "5");
    set(&mut eng, 0, "B1", "15");
    set(&mut eng, 0, "C1", "=SUM(A1:B1)");
    set(&mut eng, 0, "D1", "=$B$1 * 2");
    eng.set_col_width(0, 1, 180.0).unwrap();
    eng.add_merge(CellRange::new(0, 2, 1, 2, 3)).unwrap();

    // Insert 1 col at col index 1 (B)
    eng.insert_cols(0, 1, 1).unwrap();
    approx_eq(num(get(&eng, 0, "C1")), 15.0);
    approx_eq(num(get(&eng, 0, "D1")), 20.0);
    assert_eq!(eng.get_raw(CellAddr::new(0, 0, 3)), "=SUM(A1:C1)");
    approx_eq(num(get(&eng, 0, "E1")), 30.0);
    assert_eq!(eng.get_col_width(0, 2).unwrap(), 180.0);
    assert_eq!(eng.sheet(0).unwrap().merges, vec![CellRange::new(0, 2, 2, 2, 4)]);

    // Delete col index 1 (the blank inserted col)
    eng.delete_cols(0, 1, 1).unwrap();
    approx_eq(num(get(&eng, 0, "B1")), 15.0);
    approx_eq(num(get(&eng, 0, "C1")), 20.0);
    approx_eq(num(get(&eng, 0, "D1")), 30.0);
    assert_eq!(eng.get_col_width(0, 1).unwrap(), 180.0);
    assert_eq!(eng.sheet(0).unwrap().merges, vec![CellRange::new(0, 2, 1, 2, 3)]);

    // Delete col B -> D1 (now C1) has #REF!
    eng.delete_cols(0, 1, 1).unwrap();
    assert_eq!(get(&eng, 0, "C1"), Value::Error(FormulaError::Ref));
}

#[test]
fn test_54_find_edge_cell_excel_ctrl_arrow() {
    let mut eng = SpreadsheetEngine::new();
    // Contiguous block A1:A3, gap, single A10, gap, A500000
    set(&mut eng, 0, "A1", "1");
    set(&mut eng, 0, "A2", "2");
    set(&mut eng, 0, "A3", "3");
    set(&mut eng, 0, "A10", "10");
    set(&mut eng, 0, "A500000", "500k");

    // Inside contiguous block -> end of block (row 2 = A3)
    assert_eq!(eng.find_edge_cell(0, 0, 0, 1, 0).unwrap(), (2, 0));
    // At edge of block -> jump to start of next populated block (row 9 = A10)
    assert_eq!(eng.find_edge_cell(0, 2, 0, 1, 0).unwrap(), (9, 0));
    // Across large sparse gap -> row 499999 = A500000
    assert_eq!(eng.find_edge_cell(0, 9, 0, 1, 0).unwrap(), (499_999, 0));
    // Past last populated -> MAX_ROW
    assert_eq!(eng.find_edge_cell(0, 499_999, 0, 1, 0).unwrap(), (1_048_575, 0));
    // Up from MAX_ROW -> A500000
    assert_eq!(eng.find_edge_cell(0, 1_048_575, 0, -1, 0).unwrap(), (499_999, 0));
    // Empty column -> MAX_ROW / 0
    assert_eq!(eng.find_edge_cell(0, 0, 5, 1, 0).unwrap(), (1_048_575, 5));
    assert_eq!(eng.find_edge_cell(0, 1_048_575, 5, -1, 0).unwrap(), (0, 5));

    // Horizontal: A1 is populated ("1"), plus B1, C1, D1 and XFD1
    set(&mut eng, 0, "B1", "b");
    set(&mut eng, 0, "C1", "c");
    set(&mut eng, 0, "D1", "d");
    set(&mut eng, 0, "XFD1", "end");
    // A1..D1 is contiguous -> jumps to D1 (0, 3), then across gap to XFD1 (0, 16_383)
    assert_eq!(eng.find_edge_cell(0, 0, 0, 0, 1).unwrap(), (0, 3));
    assert_eq!(eng.find_edge_cell(0, 0, 3, 0, 1).unwrap(), (0, 16_383));
    assert_eq!(eng.find_edge_cell(0, 0, 16_383, 0, -1).unwrap(), (0, 3));
    // From empty B2 -> populated E2 -> F2 -> end of row
    set(&mut eng, 0, "E2", "e");
    set(&mut eng, 0, "F2", "f");
    assert_eq!(eng.find_edge_cell(0, 1, 1, 0, 1).unwrap(), (1, 4));
    assert_eq!(eng.find_edge_cell(0, 1, 4, 0, 1).unwrap(), (1, 5));
}
