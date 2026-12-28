// catsofa28 (revisi) — "The Cat Who Definitely Didn't Touch the Sofa"
// Kanvas raster supersampled + encoder PNG rakitan sendiri.
// Hanya stdlib Node, sepenuhnya deterministik, tanpa teks di gambar.
import { deflateSync } from "node:zlib";
import * as fs from "node:fs";
import * as path from "node:path";

type Warna = readonly [number, number, number];
type Titik = readonly [number, number];

const LEBAR = 1024;
const TINGGI = 1024;
const FAKTOR_SUPER = 2;
const BATAS_BYTE_PNG = 1_048_576;

// Palet adegan: dinding mint, lantai kayu, sofa merah, kucing oranye.
const PALET = {
  dinding: [168, 205, 198],
  dindingBawah: [140, 184, 176],
  lisDinding: [110, 150, 144],
  lantai: [176, 124, 82],
  garisLantai: [150, 102, 64],
  karpet: [232, 214, 178],
  karpetTengah: [240, 224, 192],
  tepiKarpet: [198, 96, 84],
  sofa: [158, 44, 58],
  sofaTerang: [186, 64, 78],
  sofaGelap: [122, 32, 46],
  sofaPalingGelap: [96, 24, 38],
  robekanDalam: [70, 16, 28],
  lekukan: [112, 28, 44],
  lekukanTepi: [128, 34, 50],
  sorotLekukan: [214, 110, 120],
  kucing: [240, 144, 52],
  kucingTerang: [252, 196, 128],
  kucingGelap: [204, 104, 32],
  merahMuda: [244, 150, 158],
  hidung: [216, 96, 104],
  tinta: [38, 30, 34],
  putih: [255, 253, 248],
  kapas: [255, 248, 235],
  bayangan: [90, 58, 40],
  kayuGelap: [70, 48, 38],
} as const satisfies Record<string, Warna>;

/** Kanvas RGB yang digambar pada resolusi supersampled lalu diturunkan. */
class Kanvas {
  private readonly lebarSuper = LEBAR * FAKTOR_SUPER;
  private readonly tinggiSuper = TINGGI * FAKTOR_SUPER;
  private readonly piksel = new Uint8ClampedArray(
    this.lebarSuper * this.tinggiSuper * 3,
  );

  private campur(sx: number, sy: number, warna: Warna, alfa: number): void {
    if (alfa <= 0) return;
    if (sx < 0 || sy < 0 || sx >= this.lebarSuper || sy >= this.tinggiSuper) return;
    const indeks = (sy * this.lebarSuper + sx) * 3;
    for (let kanal = 0; kanal < 3; kanal++) {
      this.piksel[indeks + kanal] =
        this.piksel[indeks + kanal] * (1 - alfa) + warna[kanal] * alfa;
    }
  }

  /** Sapu kotak pembatas; titik yang lolos uji bentuk diberi warna. */
  private sapu(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    diDalam: (x: number, y: number) => boolean,
    warna: Warna,
    alfa = 1,
  ): void {
    const sxAwal = Math.max(0, Math.floor(x0 * FAKTOR_SUPER));
    const syAwal = Math.max(0, Math.floor(y0 * FAKTOR_SUPER));
    const sxAkhir = Math.min(this.lebarSuper - 1, Math.ceil(x1 * FAKTOR_SUPER));
    const syAkhir = Math.min(this.tinggiSuper - 1, Math.ceil(y1 * FAKTOR_SUPER));
    for (let sy = syAwal; sy <= syAkhir; sy++) {
      const y = (sy + 0.5) / FAKTOR_SUPER;
      for (let sx = sxAwal; sx <= sxAkhir; sx++) {
        const x = (sx + 0.5) / FAKTOR_SUPER;
        if (diDalam(x, y)) this.campur(sx, sy, warna, alfa);
      }
    }
  }

  kotak(x: number, y: number, w: number, h: number, warna: Warna, alfa = 1): void {
    this.sapu(x, y, x + w, y + h, (qx, qy) => qx >= x && qx < x + w && qy >= y && qy < y + h, warna, alfa);
  }

  kotakBulat(x: number, y: number, w: number, h: number, radius: number, warna: Warna, alfa = 1): void {
    this.sapu(x, y, x + w, y + h, (qx, qy) => {
      const terdekatX = Math.max(x + radius, Math.min(qx, x + w - radius));
      const terdekatY = Math.max(y + radius, Math.min(qy, y + h - radius));
      return (qx - terdekatX) ** 2 + (qy - terdekatY) ** 2 <= radius ** 2;
    }, warna, alfa);
  }

  lonjong(cx: number, cy: number, rx: number, ry: number, warna: Warna, alfa = 1): void {
    this.sapu(cx - rx, cy - ry, cx + rx, cy + ry, (qx, qy) => {
      const nx = (qx - cx) / rx;
      const ny = (qy - cy) / ry;
      return nx * nx + ny * ny <= 1;
    }, warna, alfa);
  }

  cincin(cx: number, cy: number, rx: number, ry: number, tebal: number, warna: Warna, alfa = 1): void {
    const batasDalam = 1 - tebal / Math.min(rx, ry);
    this.sapu(cx - rx, cy - ry, cx + rx, cy + ry, (qx, qy) => {
      const nx = (qx - cx) / rx;
      const ny = (qy - cy) / ry;
      const jarakKuadrat = nx * nx + ny * ny;
      return jarakKuadrat <= 1 && jarakKuadrat >= batasDalam ** 2;
    }, warna, alfa);
  }

  poligon(titikTitik: readonly Titik[], warna: Warna, alfa = 1): void {
    const xs = titikTitik.map(([x]) => x);
    const ys = titikTitik.map(([, y]) => y);
    this.sapu(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), (qx, qy) => {
      let diDalam = false;
      for (let i = 0, j = titikTitik.length - 1; i < titikTitik.length; j = i++) {
        const [xi, yi] = titikTitik[i];
        const [xj, yj] = titikTitik[j];
        if (yi > qy !== yj > qy && qx < ((xj - xi) * (qy - yi)) / (yj - yi) + xi) {
          diDalam = !diDalam;
        }
      }
      return diDalam;
    }, warna, alfa);
  }

  garis(a: Titik, b: Titik, tebal: number, warna: Warna, alfa = 1): void {
    const [ax, ay] = a;
    const [bx, by] = b;
    const vx = bx - ax;
    const vy = by - ay;
    const panjangKuadrat = vx * vx + vy * vy || 1;
    this.sapu(
      Math.min(ax, bx) - tebal, Math.min(ay, by) - tebal,
      Math.max(ax, bx) + tebal, Math.max(ay, by) + tebal,
      (qx, qy) => {
        const t = Math.max(0, Math.min(1, ((qx - ax) * vx + (qy - ay) * vy) / panjangKuadrat));
        return Math.hypot(qx - (ax + vx * t), qy - (ay + vy * t)) <= tebal / 2;
      },
      warna, alfa,
    );
  }

  /** Garis patah menyusuri daftar titik (cakaran, ekor, alis, kumis melengkung). */
  jalur(titikTitik: readonly Titik[], tebal: number, warna: Warna, alfa = 1): void {
    for (let i = 0; i + 1 < titikTitik.length; i++) {
      this.garis(titikTitik[i], titikTitik[i + 1], tebal, warna, alfa);
    }
  }

  /** Rata-ratakan blok supersample menjadi gambar akhir 1024x1024. */
  turunkanResolusi(): Uint8ClampedArray {
    const hasil = new Uint8ClampedArray(LEBAR * TINGGI * 3);
    const pembagi = FAKTOR_SUPER * FAKTOR_SUPER;
    for (let y = 0; y < TINGGI; y++) {
      for (let x = 0; x < LEBAR; x++) {
        const jumlah = [0, 0, 0];
        for (let dy = 0; dy < FAKTOR_SUPER; dy++) {
          for (let dx = 0; dx < FAKTOR_SUPER; dx++) {
            const sumber = ((y * FAKTOR_SUPER + dy) * this.lebarSuper + x * FAKTOR_SUPER + dx) * 3;
            for (let kanal = 0; kanal < 3; kanal++) jumlah[kanal] += this.piksel[sumber + kanal];
          }
        }
        const tujuan = (y * LEBAR + x) * 3;
        for (let kanal = 0; kanal < 3; kanal++) hasil[tujuan + kanal] = jumlah[kanal] / pembagi;
      }
    }
    return hasil;
  }
}

/** Gumpalan kapas isi cushion: tiga lonjong tak beraturan yang tumpang tindih. */
function gumpalanKapas(k: Kanvas, x: number, y: number, r: number, alfa = 1): void {
  k.lonjong(x, y, r, r * 0.66, PALET.kapas, alfa);
  k.lonjong(x + r * 0.7, y + r * 0.3, r * 0.62, r * 0.45, PALET.putih, alfa);
  k.lonjong(x - r * 0.65, y + r * 0.35, r * 0.55, r * 0.4, PALET.kapas, alfa);
}

function gambarRuangan(k: Kanvas): void {
  k.kotak(0, 0, LEBAR, 760, PALET.dinding);
  k.kotak(0, 700, LEBAR, 60, PALET.dindingBawah);
  k.kotak(0, 752, LEBAR, 14, PALET.lisDinding);
  k.kotak(0, 766, LEBAR, TINGGI - 766, PALET.lantai);
  for (let papan = 0; papan < 7; papan++) {
    k.kotak(0, 792 + papan * 34, LEBAR, 4, PALET.garisLantai, 0.55);
  }
  // Lukisan dinding yang miring sedikit — ikut jadi korban keributan.
  k.poligon([[742, 92], [946, 118], [934, 268], [730, 240]], [90, 70, 60]);
  k.poligon([[758, 112], [928, 134], [918, 250], [748, 226]], [214, 232, 226]);
  k.lonjong(838, 168, 44, 34, [246, 196, 92]);
  k.poligon([[758, 226], [830, 162], [884, 206], [918, 178], [918, 250], [748, 226]], [110, 164, 148]);
  // Karpet oval berlapis di tengah lantai.
  k.lonjong(520, 918, 470, 96, PALET.tepiKarpet);
  k.lonjong(520, 912, 448, 86, PALET.karpet);
  k.lonjong(520, 912, 380, 66, PALET.karpetTengah);
  // Bayangan lembut di bawah sofa (sedikit lebih lebar dari versi awal).
  k.lonjong(650, 844, 368, 44, PALET.bayangan, 0.32);
  k.lonjong(650, 840, 340, 38, PALET.bayangan, 0.18);
}

function gambarSofa(k: Kanvas): void {
  for (const kakiX of [392, 906]) k.kotak(kakiX, 796, 26, 46, PALET.kayuGelap);
  // Sandaran punggung dan dua cushion punggungnya.
  k.kotakBulat(356, 330, 612, 300, 56, PALET.sofaGelap);
  k.kotakBulat(376, 348, 572, 268, 48, PALET.sofa);
  for (const cushionX of [398, 676]) {
    k.kotakBulat(cushionX, 366, 262, 238, 40, PALET.sofaTerang);
  }
  k.kotakBulat(398, 366, 262, 238, 40, PALET.sofaGelap, 0.18);
  for (const jahitanX of [529, 807]) k.garis([jahitanX, 380], [jahitanX, 590], 5, PALET.sofaGelap, 0.5);
  // Dudukan dan dua cushion duduknya.
  k.kotakBulat(356, 588, 612, 222, 44, PALET.sofaGelap);
  k.kotakBulat(380, 600, 564, 150, 36, PALET.sofa);
  for (const cushionX of [404, 672]) {
    k.kotakBulat(cushionX, 596, 252, 128, 30, PALET.sofaTerang);
  }
  // Sandaran tangan kiri-kanan dengan sorot di bagian atas.
  for (const tanganX of [330, 892]) {
    k.kotakBulat(tanganX, 486, 104, 326, 48, PALET.sofa);
    k.kotakBulat(tanganX, 486, 104, 70, 34, PALET.sofaTerang);
  }
}

function gambarBuktiDiSofa(k: Kanvas): void {
  // Lekukan siluet kucing meringkuk di cushion duduk kiri:
  // badan bulat, kepala, dan dua segitiga telinga, diarsir seperti cekungan.
  k.lonjong(528, 670, 88, 42, PALET.sorotLekukan, 0.5);
  k.lonjong(528, 664, 86, 42, PALET.lekukanTepi);
  k.lonjong(528, 660, 74, 34, PALET.lekukan);
  k.lonjong(478, 634, 42, 34, PALET.lekukanTepi);
  k.lonjong(478, 631, 35, 28, PALET.lekukan);
  k.poligon([[450, 616], [454, 588], [472, 610]], PALET.lekukan);
  k.poligon([[486, 610], [502, 588], [508, 618]], PALET.lekukan);
  k.jalur([[452, 684], [500, 700], [566, 696], [606, 674]], 6, PALET.sorotLekukan, 0.65);

  // Tiga robekan cakaran diagonal di cushion punggung kanan.
  const robekanCakaran: readonly (readonly Titik[])[] = [
    [[706, 428], [742, 468], [730, 492], [772, 536]],
    [[752, 412], [792, 454], [780, 480], [822, 522]],
    [[798, 402], [838, 442], [826, 466], [864, 504]],
  ];
  for (const robekan of robekanCakaran) {
    k.jalur(robekan, 15, PALET.sofaPalingGelap);
    k.jalur(robekan, 6, PALET.robekanDalam);
  }
  // Isi cushion menyembul di sepanjang robekan.
  const kapasMenyembul: readonly (readonly [number, number, number])[] = [
    [730, 460, 15], [758, 500, 13], [784, 448, 14], [806, 490, 12],
    [828, 436, 13], [846, 476, 11], [716, 496, 10], [790, 526, 10],
  ];
  for (const [x, y, r] of kapasMenyembul) gumpalanKapas(k, x, y, r);

  // Jahitan sandaran tangan kiri ikut robek, kapasnya keluar.
  const robekanTangan: readonly Titik[] = [[352, 560], [392, 596], [368, 636], [404, 672]];
  k.jalur(robekanTangan, 13, PALET.sofaPalingGelap);
  k.jalur(robekanTangan, 5, PALET.robekanDalam);
  k.lonjong(384, 612, 17, 12, PALET.kapas);
  k.lonjong(398, 624, 11, 8, PALET.putih);
  k.lonjong(376, 652, 14, 10, PALET.kapas);
}

function gambarBantalJatuh(k: Kanvas): void {
  // Cushion terjungkal di lantai kanan depan, sisi tebalnya kelihatan.
  k.poligon([[640, 884], [852, 838], [906, 922], [906, 950], [700, 1000], [640, 912]], PALET.sofaPalingGelap);
  k.poligon([[640, 884], [700, 972], [700, 1000], [640, 912]], PALET.sofaGelap);
  k.poligon([[700, 972], [906, 922], [906, 950], [700, 1000]], [104, 26, 40]);
  k.poligon([[640, 884], [852, 838], [906, 922], [700, 972]], PALET.sofaTerang);
  k.poligon([[664, 882], [842, 846], [884, 912], [708, 950]], [196, 76, 90]);
  k.garis([700, 872], [842, 918], 6, PALET.sofaGelap, 0.6);
  // Bantal yang jatuh pun kena cakaran.
  k.jalur([[724, 876], [758, 900], [748, 912], [788, 934]], 11, PALET.sofaPalingGelap);
  k.jalur([[762, 862], [796, 886], [786, 898], [824, 918]], 11, PALET.sofaPalingGelap);
  k.lonjong(762, 904, 14, 10, PALET.kapas);
  k.lonjong(802, 892, 12, 9, PALET.putih);
}

function gambarBuluBerserakan(k: Kanvas): void {
  const gumpalanDiManaMana: readonly (readonly [number, number, number])[] = [
    [470, 742, 16], [596, 756, 14], [648, 730, 18], [880, 760, 15],
    [430, 830, 17], [560, 866, 15], [330, 892, 16], [940, 862, 14],
    [500, 940, 18], [250, 820, 14], [610, 820, 13], [452, 646, 12],
  ];
  for (const [x, y, r] of gumpalanDiManaMana) {
    k.lonjong(x, y, r, r * 0.62, PALET.kapas, 0.95);
    k.lonjong(x + r * 0.5, y - r * 0.25, r * 0.6, r * 0.42, PALET.putih, 0.95);
  }
  // Helai bulu oranye: lengkungan kecil berselang arah.
  const helaiBulu: readonly (readonly [number, number, number])[] = [
    [486, 700, 0], [580, 716, 1], [700, 752, 0], [820, 726, 1],
    [392, 780, 1], [640, 878, 0], [300, 936, 1], [880, 806, 0],
    [540, 800, 1], [440, 896, 0], [760, 792, 1], [356, 700, 0],
  ];
  for (const [x, y, terbalik] of helaiBulu) {
    const arah = terbalik ? -1 : 1;
    k.jalur([[x - 16, y], [x - 5, y - 7 * arah], [x + 8, y - 6 * arah], [x + 17, y + 2]], 4.5, PALET.kucing, 0.9);
    k.jalur([[x - 12, y + 6], [x, y], [x + 13, y + 5]], 3.5, PALET.kucingGelap, 0.8);
  }
}

function gambarKucing(k: Kanvas): void {
  // Tersangka utama: duduk tegak sopan di kiri sofa, sangat tidak bersalah.
  k.lonjong(196, 898, 138, 27, PALET.bayangan, 0.32);
  k.lonjong(196, 894, 118, 22, PALET.bayangan, 0.16);

  // Ekor melingkar ke depan, ujungnya terangkat.
  k.jalur([[96, 856], [66, 806], [78, 742], [118, 700]], 44, PALET.kucing);
  k.garis([84, 776], [112, 762], 10, PALET.kucingGelap, 0.75);
  k.garis([92, 726], [120, 718], 10, PALET.kucingGelap, 0.75);
  k.lonjong(120, 694, 26, 24, PALET.kucingTerang);

  // Badan dan dada krem.
  k.lonjong(196, 788, 118, 122, PALET.kucing);
  k.lonjong(196, 700, 96, 128, PALET.kucing);
  k.lonjong(196, 724, 58, 96, PALET.kucingTerang);
  const belangBadan: readonly (readonly [Titik, Titik])[] = [
    [[112, 700], [146, 712]], [[108, 748], [144, 756]],
    [[280, 700], [246, 712]], [[284, 748], [248, 756]],
  ];
  for (const [awal, akhir] of belangBadan) k.garis(awal, akhir, 11, PALET.kucingGelap, 0.8);

  // Kaki depan lurus ke bawah, telapak rapat — sopan sekali.
  for (const kakiX of [146, 206]) {
    k.kotakBulat(kakiX, 742, 40, 138, 19, PALET.kucing);
    k.garis([kakiX + 2, 756], [kakiX + 2, 866], 5, PALET.kucingGelap, 0.65);
    k.garis([kakiX + 38, 756], [kakiX + 38, 866], 5, PALET.kucingGelap, 0.65);
    k.lonjong(kakiX + 20, 886, 34, 18, PALET.kucingTerang);
    k.garis([kakiX + 10, 878], [kakiX + 10, 892], 4, PALET.kucingGelap, 0.7);
    k.garis([kakiX + 30, 878], [kakiX + 30, 892], 4, PALET.kucingGelap, 0.7);
  }
  k.lonjong(96, 878, 40, 20, PALET.kucing);
  k.lonjong(296, 878, 40, 20, PALET.kucing);

  // Kepala besar bundar; telinga digambar sesudahnya supaya menempel rapi.
  k.lonjong(196, 486, 122, 108, PALET.kucing);
  k.poligon([[104, 446], [92, 338], [186, 398]], PALET.kucing);
  k.poligon([[288, 446], [300, 338], [206, 398]], PALET.kucing);
  k.poligon([[116, 430], [108, 366], [168, 404]], PALET.merahMuda);
  k.poligon([[276, 430], [284, 366], [224, 404]], PALET.merahMuda);
  const belangDahi: readonly (readonly [Titik, Titik])[] = [
    [[160, 396], [164, 430]], [[196, 390], [196, 426]], [[232, 396], [228, 430]],
  ];
  for (const [awal, akhir] of belangDahi) k.garis(awal, akhir, 10, PALET.kucingGelap, 0.85);
  k.lonjong(196, 548, 62, 42, PALET.kucingTerang);

  // Mata lebar polos menatap lurus ke penonton, lengkap dengan kilau ganda.
  for (const mataX of [146, 246]) {
    k.lonjong(mataX, 492, 34, 40, PALET.putih);
    k.lonjong(mataX, 496, 19, 26, PALET.tinta);
    k.lonjong(mataX - 7, 484, 8, 10, PALET.putih);
    k.lonjong(mataX + 7, 506, 4.5, 6, PALET.putih);
  }
  // Alis terangkat: "siapa, aku?"
  k.jalur([[116, 440], [146, 428], [176, 440]], 7, PALET.kucingGelap);
  k.jalur([[216, 440], [246, 428], [276, 440]], 7, PALET.kucingGelap);
  // Hidung mungil dan mulut "o" kecil tanda tak berdosa.
  k.poligon([[184, 534], [208, 534], [196, 548]], PALET.hidung);
  k.cincin(196, 564, 11, 13, 5, PALET.tinta, 0.9);
  // Kumis dan rona pipi.
  const kumis: readonly (readonly [Titik, Titik])[] = [
    [[128, 540], [52, 524]], [[128, 554], [56, 556]],
    [[264, 540], [340, 524]], [[264, 554], [336, 556]],
  ];
  for (const [awal, akhir] of kumis) k.garis(awal, akhir, 4, PALET.putih, 0.9);
  k.lonjong(112, 540, 20, 12, PALET.merahMuda, 0.55);
  k.lonjong(280, 540, 20, 12, PALET.merahMuda, 0.55);

  // Bukti tak terbantahkan: kapas cushion nempel di kepala dan telinga,
  // ditambah sehelai bulu kapas nyangkut di dada dan kaki.
  k.lonjong(262, 386, 30, 24, PALET.kapas);
  k.lonjong(240, 368, 22, 18, PALET.putih);
  k.lonjong(286, 364, 18, 15, PALET.kapas);
  k.lonjong(118, 398, 16, 13, PALET.kapas);
  k.lonjong(132, 384, 12, 10, PALET.putih);
  k.lonjong(252, 398, 13, 10, PALET.putih, 0.9);
  k.lonjong(238, 676, 15, 11, PALET.kapas);
  k.lonjong(150, 820, 13, 10, PALET.kapas);
}

// ---- Encoder PNG rakitan sendiri ----
const TABEL_CRC = (() => {
  const tabel = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabel[n] = c;
  }
  return tabel;
})();

function hitungCrc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = TABEL_CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function buatChunk(jenis: string, isi: Buffer): Buffer {
  const panjang = Buffer.alloc(4);
  panjang.writeUInt32BE(isi.length, 0);
  const badan = Buffer.concat([Buffer.from(jenis, "ascii"), isi]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(hitungCrc32(badan), 0);
  return Buffer.concat([panjang, badan, crc]);
}

function enkodePng(gambarRgb: Uint8ClampedArray): Buffer {
  const bytePerBaris = 1 + LEBAR * 3;
  const mentah = Buffer.alloc(TINGGI * bytePerBaris);
  for (let y = 0; y < TINGGI; y++) {
    mentah[y * bytePerBaris] = 0; // filter: none
    Buffer.from(gambarRgb.buffer, y * LEBAR * 3, LEBAR * 3).copy(mentah, y * bytePerBaris + 1);
  }
  const kepala = Buffer.alloc(13);
  kepala.writeUInt32BE(LEBAR, 0);
  kepala.writeUInt32BE(TINGGI, 4);
  kepala[8] = 8; // kedalaman bit
  kepala[9] = 2; // tipe warna RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    buatChunk("IHDR", kepala),
    buatChunk("IDAT", deflateSync(mentah, { level: 9 })),
    buatChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- Rakit adegan, validasi, lalu tulis ----
const kanvas = new Kanvas();
gambarRuangan(kanvas);
gambarSofa(kanvas);
gambarBuktiDiSofa(kanvas);
gambarBantalJatuh(kanvas);
gambarBuluBerserakan(kanvas);
gambarKucing(kanvas);

const png = enkodePng(kanvas.turunkanResolusi());
if (LEBAR !== 1024 || TINGGI !== 1024) throw new Error("dimensi harus tepat 1024x1024");
if (png.length > BATAS_BYTE_PNG) throw new Error(`PNG terlalu besar: ${png.length} byte`);
if (png.readUInt32BE(16) !== 1024 || png.readUInt32BE(20) !== 1024) {
  throw new Error("IHDR tidak cocok dengan 1024x1024");
}

const folderKeluaran = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
fs.mkdirSync(folderKeluaran, { recursive: true });
fs.writeFileSync(path.join(folderKeluaran, "entry.png"), png);
console.log(`entry.png ${LEBAR}x${TINGGI} ${png.length} byte`);
