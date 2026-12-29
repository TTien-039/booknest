-- Migration bổ sung: yêu cầu trả toàn bộ đơn hàng và hộp thư hỗ trợ.
-- Chạy một lần trên database BookNest hiện có. Có thể chạy lặp lại an toàn.

CREATE TABLE IF NOT EXISTS YEUCAUTRASACH (
  MaYeuCau VARCHAR(30) NOT NULL PRIMARY KEY,
  MaDonHang VARCHAR(30) NOT NULL,
  MaNguoiDungKhach VARCHAR(20) NOT NULL,
  MaKhachHang VARCHAR(20) NOT NULL,
  LyDo VARCHAR(500) NOT NULL,
  TrangThai VARCHAR(30) NOT NULL DEFAULT 'CHO_TIEP_NHAN',
  NguoiXuLy VARCHAR(20) NULL,
  NgayGui DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  NgayCapNhat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_yeucautrasach_donhang (MaDonHang),
  KEY ix_yctrasach_customer (MaNguoiDungKhach, NgayGui),
  KEY ix_yctrasach_status (TrangThai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS TINNHANHOTRO (
  MaTinNhan BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  MaNguoiDungKhach VARCHAR(20) NOT NULL,
  MaNguoiGui VARCHAR(20) NOT NULL,
  VaiTroNguoiGui VARCHAR(20) NOT NULL,
  NoiDung VARCHAR(1000) NOT NULL,
  NgayGui DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  DaDoc TINYINT NOT NULL DEFAULT 0,
  KEY ix_hotro_customer_time (MaNguoiDungKhach, NgayGui, MaTinNhan),
  KEY ix_hotro_unread (MaNguoiDungKhach, DaDoc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
