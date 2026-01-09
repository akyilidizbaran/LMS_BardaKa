# OMR Web - Optik Form Okuma

Web arayüzünden optik okuma formları yükleyip sonuçları görüntüleme.

## Erişim

**URL:** `http://localhost:4000/omr`

**Gerekli Rol:** Instructor veya Admin

## Kullanım

1. Sidebar'dan **OMR** linkine tıklayın
2. PNG, JPG veya PDF dosyası sürükleyip bırakın veya tıklayarak seçin
3. Şablon seçin (varsayılan: default_v1)
4. "Yükle ve İşle" butonuna tıklayın
5. İşlem tamamlandığında önizleme ve cevap tablosunu görüntüleyin
6. "Sonuçları Onayla" ile kaydedin
7. "JSON İndir" ile dışa aktarın

## API Endpoints

| Endpoint | Açıklama |
|----------|----------|
| `POST /api/omr/upload/presign` | Yükleme URL'si al |
| `POST /api/omr/jobs` | İş oluştur |
| `GET /api/omr/jobs/:id` | İş durumu sorgula |
| `POST /api/omr/jobs/:id/confirm` | Sonuçları onayla |
| `GET /api/omr/jobs/:id/export` | JSON olarak dışa aktar |

## Teknik Detaylar

- **Polling:** İlk 20s → 1.5s aralık, sonra 3s aralık, maks. 120s
- **Dosya Limiti:** Maks. 20MB
- **PDF:** Sadece ilk sayfa işlenir (MVP)
- **UI:** AppShell, Card, Table, Badge, Button bileşenleri

## Manual QA

1. Instructor/Admin olarak giriş yapın
2. Sidebar'dan OMR'a gidin
3. Test görseli yükleyin
4. İşlem bitene kadar bekleyin
5. Cevapları kontrol edin
6. Onayla → JSON İndir
