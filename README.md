# HD Map Dataset Explorer

Viewer chạy trong trình duyệt để so sánh OpenLane V1, OpenLane-V2, nuScenes và KITScenes theo hình học, quan hệ làn và metadata cảm biến.

![BEV trong hệ xe của một frame OpenLane V1](docs/openlane-v1-bev.png)

## Chạy nhanh

1. Clone repo, rồi mở `openlane-v1.html` bằng Chrome hoặc Edge.
2. Bấm **Mở ví dụ giả lập** để xem cách hiển thị vạch làn và BEV ngay từ bản clone.
3. Mở tab **So sánh** để xem bảng đối chiếu bốn bộ dữ liệu.
4. Nhập tệp có quyền truy cập bằng nút chọn tệp của mỗi tab. Viewer xử lý dữ liệu tại máy.

Có thể chạy qua localhost với Python 3 nếu cần tải kết quả ghép nhiều frame:

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Mở `http://127.0.0.1:8000/openlane-v1.html`.

## Đầu vào theo từng tab

| Bộ dữ liệu | Tệp mở trong viewer | Nội dung kiểm tra |
| --- | --- | --- |
| [OpenLane V1](https://github.com/OpenDriveLab/OpenLane) | Một JSON nhãn và JPG tương ứng theo `file_path` | Lớp phủ `uv`, điểm `xyz`, hiệu chuẩn và BEV |
| [OpenLane-V2](https://github.com/OpenDriveLab/OpenLane-V2) | JSON theo frame trong `info/`, tùy chọn JPG đúng camera | Hình học làn, topology, pose và hiệu chuẩn |
| [nuScenes](https://www.nuscenes.org/nuscenes) | Map Expansion JSON hoặc một tệp LiDAR `.bin` | Lớp bản đồ tham chiếu hoặc đám mây điểm của một sweep |
| [KITScenes](https://github.com/KIT-MRT/kitscenes) | `map.osm`, tùy chọn `origin.json`, `calib.json`, `poses.txt` và `timestamp.reference.txt` | Hình học Lanelet2, pose và thời điểm tham chiếu |

## Ghép OpenLane V1 theo segment

Với Node.js, giải nén gói nhãn `lane3d_1000_validation_test` vào `OpenLane-V1/_packages/lane3d_1000_validation_test/` sao cho thư mục này chứa `validation/` và `test/`. Chạy:

```sh
node build-openlane-v1-merge.cjs
```

Tải lại trang qua localhost và mở phần ghép frame ở cuối tab OpenLane V1. Mỗi segment được biểu diễn trong hệ xe của frame đầu. Thư mục bộ dữ liệu, tệp mẫu cục bộ và kết quả sinh ra được Git bỏ qua.
