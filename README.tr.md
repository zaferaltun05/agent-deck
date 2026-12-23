<p align="center"><img src="assets/logo.svg" width="96" alt=""></p>

# AgentDeck

Komut satırındaki yapay zekâ ajanları için yerel bir kontrol kulesi. AgentDeck, zaten kullandığınız araçları (Claude Code, Codex, Antigravity, Aider, Ollama veya başka bir CLI) gerçek terminallerde yan yana çalıştırır, görev dağıtır, ajanların birbirinin dosyalarına karışmasını önlemeye yardım eder ve bir ajanın işini başka bir ajana denetletir.

[English](README.md) · [Kullanım kılavuzu (İngilizce)](docs/USER_GUIDE.md) · [Mimari (İngilizce)](docs/ARCHITECTURE.md)

![Üç oturumlu kule görünümü](docs/screenshots/tower-light-tr.png)

*Görüntülerde gerçek yapay zekâ çıktısı değil, test ajanları (küçük betikler) vardır.*

## Özellikler

- **Canlı terminaller:** renk, boyutlandırma, kopyalama, yapıştırma ve arama destekli gerçek Windows terminalleri (ConPTY); aynı anda bir, iki veya dört tane.
- **Görev kuyruğu:** bağımlılıklar, çalıştırma sınırı, kontrollü yeniden deneme ve paralel çalışma. Ajanı seçilmemiş görev, en az çalışmış boş ajana gider.
- **Yol sahipliği:** her görevin kendi yolları vardır. Çakışan görevler birbirini bekler. Çalışmadan sonra başka dosyaların değişip değişmediği Git ile gösterilir.
- **Karşılıklı denetim:** çalışma, başka ajanın denetimi, düzeltme isteği, onay. Ajan kendi görevini denetleyemez; kararı her zaman siz de verebilirsiniz.
- **Ekip mesajları:** ajanlar çalışırken küçük `deckmsg` aracıyla birbirine ve size yazar.
- **Devir:** görevi geçmişiyle birlikte başka bir ajana verin.
- **Projeler ve geçmiş:** ilerleme, salt okunur Git değişiklikleri, aranabilir oturum kayıtları ve Markdown raporu.
- **Kontrol sizde:** her komut, klasör başına bir kez onayınızı ister. AgentDeck, bir aracın kendi izin denetimini atlayan seçenek eklemez.
- **Yerel:** kendine ait hesap, telemetri veya bulut hizmeti yoktur. Arayüz yalnızca `127.0.0.1` üzerinde sunulur.
- Türkçe ve İngilizce, koyu ve açık tema.

## Gereksinimler

Windows 10 (1809 ve sonrası) veya 11, x64; Microsoft Edge veya güncel başka bir tarayıcı. Git isteğe bağlıdır, ancak farklar ve sahiplik denetimi için gerekir. Yapay zekâ araçlarını kendiniz kurup oturum açın; onların hesap, ücret ve koşulları geçerlidir.

## Başlatma

**Taşınabilir paket:** ZIP dosyasını [sürümler sayfasından](https://github.com/zaferaltun05/agent-deck/releases) indirin, `SHA256SUMS.txt` ile karşılaştırın, çıkarın ve `AgentDeck.exe` dosyasını çalıştırın. Program imzalı değildir; Windows SmartScreen ilk açılışta uyarabilir.

**Kaynak koddan** (Node.js 24 veya sonrası):

```
npm ci
npm run build
npm start
```

## Geliştirme

| Komut | Amaç |
|---|---|
| `npm run typecheck` | TypeScript denetimi |
| `npm test` | Test ajanlarıyla birim ve entegrasyon testleri; yapay zekâ hizmeti kullanılmaz |
| `npm run test:e2e` | Derlenen uygulamayı kurulu Edge'de sürer |
| `npm run package` | `releases/<sürüm>/` içinde taşınabilir paket |

Ayrıca: [CONTRIBUTING.md](CONTRIBUTING.md), [bilinen sınırlar](docs/KNOWN_LIMITATIONS.md), [SECURITY.md](SECURITY.md).

## Nasıl geliştirildi?

AgentDeck, insan yönlendirmesiyle yapay zekâ kodlama ajanları (Claude Code ve Antigravity) kullanılarak geliştirildi. İnceleme notları: [docs/REVIEW.md](docs/REVIEW.md).

## Lisans

[MIT](LICENSE). Birlikte gelen bileşenler: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Ürün adları yalnızca araçları tanımlar; AgentDeck'in üreticileriyle bağı yoktur.
