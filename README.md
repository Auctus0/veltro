# Veltro

Veltro; Rust ve Tauri v2 tabanlı, Windows masaüstü odaklı, üç bağımsız çalıştırılabilir uygulamadan (`.exe`) oluşan hafif bir ofis paketidir. Tüm belge ayrıştırma, formül hesaplama, OOXML serileştirme ve Unicode PDF üretimi yerel Rust katmanında yürütülür; kullanıcı arayüzü ise paylaşımlı bir React ve TypeScript bileşen kütüphanesi üzerinden WebView2 içinde çalışır.

## Uygulamalar

| Uygulama | Çalıştırılabilir Dosya | Desteklenen Formatlar | Dışa Aktarım | Temel Motor |
| --- | --- | --- | --- | --- |
| **Veltro Write** | `veltro-write.exe` | `.docx` (okuma ve yazma) | `.pdf` | TipTap v3 + `veltro-ooxml` + `veltro-pdf` |
| **Veltro Grid** | `veltro-grid.exe` | `.xlsx`, `.csv` (okuma ve yazma) | `.csv`, `.pdf` | HTML5 Canvas + `veltro-formula` + `veltro-ooxml` + `veltro-pdf` |
| **Veltro Deck** | `veltro-deck.exe` | `.pptx` (okuma ve yazma) | `.pdf` | React SVG/DOM Tuval + `veltro-ooxml` + `veltro-pdf` |

## Mimari ve Depo Yapısı

```text
office/
├── Cargo.toml                  # Rust çalışma alanı ve release profili (opt-level = "s", thin LTO)
├── package.json                # npm workspaces ve ortak ön uç bağımlılıkları
├── crates/
│   ├── veltro-core/            # Yapılandırma, son dosyalar, atomik dosya yazımı ve çökme kurtarma
│   ├── veltro-ooxml/           # .docx, .xlsx, .pptx okuma/yazma ve ortak ara gösterim modeli
│   ├── veltro-formula/         # Elektronik tablo motoru, 77 İngilizce Excel fonksiyonu ve CSV I/O
│   └── veltro-pdf/             # Saf Rust Unicode TrueType PDF dışa aktarım motoru
├── packages/
│   └── ui/                     # @veltro/ui — ortak Ribbon, FileBackstage, tema, kısayol ve diyaloglar
├── apps/
│   ├── write/                  # @veltro/write — kelime işlemci (React + Tauri v2)
│   ├── grid/                   # @veltro/grid — elektronik tablo uygulaması (React + Tauri v2)
│   └── deck/                   # @veltro/deck — sunum düzenleyici (React + Tauri v2)
└── scripts/
    ├── generate-icons.mjs                # Uygulama simgelerini (.png, .ico) üreten Node.js betiği
    ├── register-windows-associations.ps1 # Taşınabilir/kurulu sürümler için Windows HKCU dosya ilişkilendirme betiği
    └── package-windows.ps1               # Taşınabilir .exe ve NSIS kurulum paketlerini derleyen PowerShell betiği
```

### Crate ve Paket Sorumlulukları

- `veltro-core`: `directories` ile platform dizin çözümleme (`settings.json`, `recent_files.json`), geçici dosya üzerinden atomik yazım (`AtomicWriter`) ve belge bazlı çökme kurtarma anlık görüntüleri (`RecoveryManager`).
- `veltro-ooxml`: `zip` ve `quick-xml` kullanarak `.docx`, `.xlsx` ve `.pptx` arşivlerini okuyan/yazan ortak ara gösterim (`WordDocument`, `Workbook`, `Presentation`) katmanı.
- `veltro-formula`: Sözcük çözümleyici (`lexer`), AST ayrıştırıcı (`parser`), bağımlılık grafiği (`DependencyGraph`), topolojik yeniden hesaplama, aralık sıralama/filtreleme ve RFC-4180 CSV ayrıştırıcı/yazıcı.
- `veltro-pdf`: `pdf-writer` ve `ttf-parser` ile sıfırdan PDF üreten ve sistemdeki TrueType yazı tiplerini (`Segoe UI`, `Arial`, `Calibri`, yedek olarak `DejaVu Sans`) `Type0`/`CIDFontType2` olarak gömen motor.
- `@veltro/ui`: Üç uygulama arasında paylaşılan şerit menü (`Ribbon`), dosya görünümü (`FileBackstage`), kurtarma çubuğu (`RecoveryBanner`), bul/değiştir, renk/yazı tipi seçicileri, Açık/Koyu ve Liquid Glass (`Cam` / `Cam Koyu`) temaları ve klavye kısayol yöneticisi (`useShortcuts`).

## Teknik Özellikler

### Ortak Altyapı

- **OOXML Okuma ve Yazma**: `.docx`, `.xlsx` ve `.pptx` dosyaları harici bir çalışma zamanı veya ofis kurulumu gerektirmeden doğrudan Rust tarafında işlenir.
- **Unicode Türkçe PDF Motoru**: Gömülü TrueType yazı tipi desteğiyle Türkçe karakterler (`ç`, `ğ`, `ı`, `İ`, `ö`, `ş`, `ü`) belgelerde, tablolarda ve slaytlarda kayıpsız dışa aktarılır.
- **Çökme Kurtarma**: Varsayılan 30 saniye aralıklı otomatik kurtarma kaydı tutar; uygulama açılışında kaydedilmemiş oturumlar için kurtarma seçeneği sunar.
- **Windows Dosya İlişkilendirmeleri**: NSIS kurulum paketleri (`hooks.nsh`) `.docx` (Veltro Write), `.xlsx`/`.csv` (Veltro Grid) ve `.pptx` (Veltro Deck) uzantılarını `HKCU\Software\Classes` ve `RegisteredApplications` üzerinden kaydedip Masaüstü kısayolları oluşturur. Taşınabilir `.exe` kullanımı veya toplu kayıt için `scripts/register-windows-associations.ps1` betiği (`-Unregister` ile geri alınabilir) ve uygulama içi **Dosya** menüsündeki **"Varsayılan Uygulama Olarak Ayarla"** seçeneği kullanılabilir; çift tıklamayla gönderilen dosya yolu başlangıçta otomatik yüklenir.

### Veltro Write

- TipTap v3 tabanlı zengin metin düzenleme: başlık düzeyleri, kalın/italik/altı çizili/üstü çizili/üst simge/alt simge biçimlendirme, metin ve vurgu rengi, yazı tipi ve punto seçimi, hizalama, alıntı, girinti düzeyi, madde işaretli ve numaralı listeler, yatay çizgi, köprü (`Ctrl+K`), tablo ve görsel ekleme.
- Çoklu sayfa düzeni ve yazdırma denetimi: otomatik taşma sayfalama, **Boş Sayfa** ve sayfa sonu (`Ctrl+Enter`) ekleme, sayfa başına altbilgi/numaralandırma, A4/Letter boyutları, dikey/yatay yönlendirme, kenar boşluğu önayarları (Normal 25,4 mm, Dar 12,7 mm, Geniş 38,1 mm), cetvel, sağ tık bağlam menüsü, yakınlaştırma ve bul/değiştir.

### Veltro Grid

- Kademeli genişleyen sanallaştırılmış HTML5 Canvas tablo görünümü: Excel uyumlu `1.048.576` satır ve `16.384` sütun (`A1`–`XFD1048576`) adresi, seyrek (sparse) viewport IPC ve delta geri al/yinele, `O(log k)` sütun/satır boyut ofsetleri, bölme dondurma, hücre birleştirme, satır/sütun ekleme ve silme, sağ tık bağlam menüsü.
- 77 İngilizce Excel fonksiyonu: canlı formül otomatik tamamlama, Matematik/İstatistik (27), Mantıksal (14), Arama/Başvuru (9), Metin (18) ve Tarih/Saat (9) kategorilerinde tam formül değerlendirme ve bağımlılık grafiği tabanlı yeniden hesaplama.
- Çoklu sayfa yönetimi, `Ctrl+Ok` / `Ctrl+End` kenar gezinmesi, aralık sıralama ve sütun değerine göre filtreleme, çubuk (`Bar`), çizgi (`Line`) ve pasta (`Pie`) grafik katmanları, UTF-8 BOM destekli CSV içe/dışa aktarma ve durum çubuğunda seçim istatistikleri.

### Veltro Deck

- 16:9 ve 4:3 slayt en-boy oranları; 5 hazır düzen (`Title`, `TitleAndContent`, `TwoColumn`, `SectionHeader`, `Blank`) ve `React.memo` destekli slayt küçük resim listesi.
- `Shift+Click` ve dikdörtgen seçim kutusuyla çoklu öğe seçimi, `Hizala` menüsü, sağ tık bağlam menüsü, `rAF` akıcı sürükleme/boyutlandırma/döndürme, metin kutusu, şekil (`Rect`, `RoundedRect`, `Ellipse`, `Triangle`, `Arrow`, `Line`), görsel ve tablo katman yönetimi.
- Slayt geçişleri (`None`, `Fade`, `Slide`), konuşmacı notları ve gelişmiş tam ekran sunum modu (`F5` / `Shift+F5`, `L` lazer işaretçi, `B`/`W` siyah/beyaz ekran, `N` konuşmacı notları).

## Gereksinimler

- **İşletim Sistemi**: Windows 10 veya Windows 11 (Microsoft Edge WebView2 Çalışma Zamanı dahil)
- **Rust**: `stable` araç zinciri ve `x86_64-pc-windows-msvc` hedefi
- **Node.js ve npm**: Node.js 20+ ve npm
- **Paketleme (İsteğe Bağlı)**: NSIS kurulum oluşturucusu (`scripts/package-windows.ps1` için Tauri bundler tarafından kullanılır)

## Geliştirme ve Test Komutları

Bağımlılıkları yükleme:

```powershell
npm install
```

Rust testlerini ve statik denetimi çalıştırma:

```powershell
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```

TypeScript tip denetimi:

```powershell
npm run typecheck
```

Ön uç geliştirme sunucusunu başlatma:

```powershell
npm run dev -w @veltro/write
npm run dev -w @veltro/grid
npm run dev -w @veltro/deck
```

Tauri masaüstü penceresiyle geliştirme modunda başlatma:

```powershell
npm run tauri -w @veltro/write -- dev
npm run tauri -w @veltro/grid -- dev
npm run tauri -w @veltro/deck -- dev
```

Windows taşınabilir `.exe` ve NSIS kurulum dosyalarını derleme:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/package-windows.ps1
```

Betik; `@veltro/ui` paketini ve üç Tauri uygulamasını release profilinde derler, çıktıları `dist/portable/` ve `dist/installers/` dizinlerine kopyalar ve her dosyanın 25 MB sınırının altında olduğunu doğrular.

Taşınabilir veya kurulu uygulamalar için Windows dosya ilişkilendirmelerini ve kısayollarını kaydetme (kaldırmak için `-Unregister` ekleyin):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/register-windows-associations.ps1
```

## Derleme Çıktı Boyutları

`scripts/package-windows.ps1` ile ölçülen release derleme çıktıları (`opt-level = "s"`, `lto = "thin"`, `strip = true`, `panic = "abort"`):

| Tür | Dosya | Boyut (MB) | Boyut (Bayt) |
| --- | --- | --- | --- |
| Taşınabilir `.exe` | `dist/portable/veltro-write.exe` | 4,92 MB | 5.161.984 |
| Taşınabilir `.exe` | `dist/portable/veltro-grid.exe` | 5,20 MB | 5.448.192 |
| Taşınabilir `.exe` | `dist/portable/veltro-deck.exe` | 4,81 MB | 5.043.200 |
| NSIS Kurulum | `dist/installers/Veltro-Write-Setup.exe` | 1,79 MB | 1.871.834 |
| NSIS Kurulum | `dist/installers/Veltro-Grid-Setup.exe` | 1,79 MB | 1.872.867 |
| NSIS Kurulum | `dist/installers/Veltro-Deck-Setup.exe` | 1,66 MB | 1.740.674 |

## Temel Klavye Kısayolları

### Ortak Kısayollar

| Kısayol | İşlev |
| --- | --- |
| `Ctrl+N` | Yeni belge / çalışma kitabı / sunum |
| `Ctrl+O` | Dosya aç |
| `Ctrl+S` | Kaydet |
| `Ctrl+Shift+S` | Farklı kaydet (Write, Grid) |
| `Ctrl+Z` / `Ctrl+Y` | Geri al / Yinele |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Kopyala / Kes / Yapıştır |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | Kalın / İtalik / Altı çizili |
| `Ctrl+P` | Yazdır (Write, Grid) |
| `Ctrl+F1` | Şerit menüyü daralt / genişlet |

### Uygulamaya Özgü Kısayollar

| Uygulama | Kısayol | İşlev |
| --- | --- | --- |
| **Veltro Write** | `Ctrl+F` | Belgede bul |
| **Veltro Write** | `Ctrl+H` | Bul ve değiştir |
| **Veltro Write** | `Ctrl+Enter` / `Ctrl+K` | Sayfa sonu ekle / Bağlantı ekle |
| **Veltro Grid** | `F2` | Aktif hücreyi düzenleme moduna al |
| **Veltro Grid** | `Enter` / `Tab` / Ok Tuşları | Hücreler arası gezinme (`Shift` ile seçimi genişletme, `Ctrl+Ok` ile kenara atlama) |
| **Veltro Grid** | `Home` / `Ctrl+Home` / `Ctrl+End` | Satır başına, `A1` hücresine veya kullanılan son hücreye git |
| **Veltro Grid** | `PageUp` / `PageDown` | 20 satır yukarı / aşağı kaydır |
| **Veltro Grid** | `Delete` / `Backspace` | Seçili hücre içeriğini temizle |
| **Veltro Deck** | `F5` / `Shift+F5` | Sunumu baştan / aktif slayttan başlat |
| **Veltro Deck** | `Ctrl+D` | Seçili öğeyi çoğalt |
| **Veltro Deck** | `Delete` / `Backspace` | Seçili öğeyi sil |
| **Veltro Deck** | Ok Tuşları / `Shift` + Ok Tuşları | Seçili öğeyi 2 px / 12 px kaydır |
| **Veltro Deck** (Sunum) | `Space`, `Enter`, `PageDown`, `ArrowRight`/`Down` | Sonraki slayt |
| **Veltro Deck** (Sunum) | `Backspace`, `PageUp`, `ArrowLeft`/`Up` | Önceki slayt |
| **Veltro Deck** (Sunum) | `L` / `B` / `W` / `N` | Lazer işaretçi / Siyah ekran / Beyaz ekran / Konuşmacı notları |
| **Veltro Deck** (Sunum) | `Esc` | Sunum modundan çık |
