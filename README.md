# Dünya Kupası · Fiske Futbol

Tek telefonda bota karşı hızlı maç, iki kişilik maç, millî takımlarla turnuva ve 10 atışlık frikik antrenmanı oynanabilir. Oyun için ağ bağlantısı gerekmez. Kayıtlar cihazdaki uygulama verilerinde saklanır.

## Turnuva ve diziliş

Ülkeni seçtikten sonra zorluk seviyesini ve maç süresini belirle. Bu iki ayar turnuva sonuna kadar sabit kalır. Hızlı maç ayarları kayıtlı turnuvayı etkilemez.

Hazır dizilişlerden birini seç veya **Özel diziliş** düğmesine dokun. Kaleci dışındaki oyuncuları sürükleyebilir ya da oyuncuyu seçip sahada boş bir yere dokunabilirsin. Ceza sahalarını ve santra noktasını boş bırak. **Turnuvayı Başlat** ile diziliş kaydedilir. Turnuva sırasında taktik menüsünden kaydettiğin dizilişe dönebilirsin.

Kaleciler kale önünde sağa sola adım atar. İsabetli pasın ardından topu alan oyuncuyla istediğin yöne vurmak için parmağını o yönün tersine çekip bırak. Çizgi güç arttıkça beyazdan sarıya ve turuncuya döner. Pembe çizgi pası gösterir.

## Android'de deneme

GitHub Actions içindeki **Fiske Mobil** çalışmasının **Fiske-Futbol-Android** paketini indir ve ZIP'i aç.

- **Fiske-Futbol-debug.apk** doğrudan telefon testi içindir. Telefonda **Fiske Futbol 2** adıyla görünür. Paket kimliği `com.ekrem1826.fiskefutbol.v2` olduğu için ilk sürümle yan yana kurulabilir. İlk sürümün kayıtları eski uygulamada kalır.
- **index.html** AppMint gibi tek HTML alan araçlar içindir. JavaScript, DOM depolama, donanım hızlandırma ve WebGL 2 açık olmalı. Bu sayfa stil ve kodu içerir. Kaynak dizindeki `index.html` ise geliştirme girişidir.
- **Mobile-screens** ayrı bir pakettir. Otomatik tarayıcı testinde alınan ekran görüntülerini içerir.

Android paketi API 26 ve üzerini hedefleyen cihazlara kurulabilir. Oyunu açmak için güncel bir Android System WebView ve WebGL 2 desteği gerekir. Görünüm dikeydir. Uygulama, HTML'yi APK içinden okur ve internet izni istemez. Android geri düğmesi maç sırasında duraklatma menüsünü açar.

**İmzalama** — Her geçici CI ortamında yeni bir test anahtarı üretilir. Ayrı çalışmalardaki APK'lar birbirinin üzerine güncelleme olarak kurulamayabilir. Uygulamayı kaldırmak yerel kayıtları siler. Dağıtım ve kayıtları koruyan güncellemeler için kalıcı yayın anahtarı, artan sürüm kodu ve sabit paket kimliği kullan. Özel anahtarı depoya koyma.

## Geliştirme ve paketleme

Node.js 24 ile proje kökünde aşağıdaki komutları çalıştır.

```sh
npm install
npm run dev
npm run lint
npm test
npm run build:mobile
```

`npm run build:mobile` güncel tek dosyayı **mobile/index.html** konumunda üretir. `public/fiske-futbol-tek-dosya.html` önceki sürüme aittir. Mobil derlemeye katılmaz.

Linux veya WSL ortamında Android SDK Platform 35, Build Tools 35.0.0, JDK 17 veya üstü ve zip kurulu, ANDROID_HOME tanımlı olmalıdır.

```sh
npm run build:apk
```

Bu komut HTML'yi yeniden üretir, Android kabuğunu derler, deneme APK'sını imzalar ve imzayı doğrular. Yerel derlemede aynı Android kullanıcı dizini kullanıldığında test anahtarı korunur.

## Doğrulama

`npm test` oyun fiziği, pas, kaleci, takım boyutları, kamera kadrajı ve otomatik maç simülasyonlarını çalıştırır. Çevrimdışı oyun testi için Chrome yüklü ortamda aşağıdaki komutları çalıştır.

```sh
npm run build:mobile
npm install --no-save playwright-core@1.56.1
node scripts/mobile-smoke.mjs
```

Tarayıcı testi çevrimdışı başlangıcı, farklı ekran genişliklerini, takım aramasını, maç açmayı, çekip bırakmayı, kamera değişimini, arka plana geçişi, frikik modunu ve turnuva kaydını denetler. Gerçek cihazda ayrıca ilk açılış, Android geri tuşu, iki parmakla yakınlaştırma, ses, titreşim ve uzun maç performansını kontrol et.
