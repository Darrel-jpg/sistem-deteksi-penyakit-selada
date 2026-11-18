from pathlib import Path
import csv

import yaml
from ultralytics import YOLO

ROOT_DIR = Path(__file__).resolve().parent
MODEL_PATH = ROOT_DIR / "runs" / "detect" / "train" / "weights" / "best.pt"
DATA_PATH = ROOT_DIR / "dataset" / "data.yaml"


def main():
    if not MODEL_PATH.is_file():
        raise FileNotFoundError(
            f"Model tidak ditemukan: {MODEL_PATH}\n"
            "Pastikan best.pt berada di runs/detect/train/weights/."
        )

    if not DATA_PATH.is_file():
        raise FileNotFoundError(
            f"Konfigurasi dataset tidak ditemukan: {DATA_PATH}\n"
            "Pastikan file data.yaml berada di dalam folder dataset/."
        )

    with DATA_PATH.open("r", encoding="utf-8") as file:
        data_config = yaml.safe_load(file) or {}

    split = "test" if data_config.get("test") else "val"
    if split == "val":
        print("Peringatan: bagian 'test' tidak ditemukan di data.yaml.")
        print("Evaluasi akan menggunakan data 'val'.\n")

    print(f"Memuat model: {MODEL_PATH}")
    model = YOLO(str(MODEL_PATH))

    print(f"Memulai evaluasi menggunakan data: {split}\n")
    results = model.val(
        data=str(DATA_PATH),
        split=split,
        imgsz=640,
        batch=4,
        workers=0,
        plots=True,
        project=str(ROOT_DIR / "runs" / "evaluation"),
        name=f"{split}_results",
        exist_ok=True,
        verbose=True,
    )

    # Tampilkan metrik utama object detection.
    box = results.box
    precision = float(box.mp)
    recall = float(box.mr)
    map50 = float(box.map50)
    map50_95 = float(box.map)

    print("\n========== HASIL EVALUASI ==========")
    print(f"Dataset yang diuji : {split}")
    print(f"Precision          : {precision:.4f}")
    print(f"Recall             : {recall:.4f}")
    print(f"mAP50              : {map50:.4f}")
    print(f"mAP50-95           : {map50_95:.4f}")
    print("====================================")

    # Simpan metrik keseluruhan ke CSV
    output_dir = ROOT_DIR / "runs" / "evaluation" / f"{split}_results"
    output_dir.mkdir(parents=True, exist_ok=True)

    summary_path = output_dir / "metrics_summary.csv"
    with summary_path.open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file)
        writer.writerow(["metric", "value"])
        writer.writerow(["dataset_split", split])
        writer.writerow(["precision", precision])
        writer.writerow(["recall", recall])
        writer.writerow(["mAP50", map50])
        writer.writerow(["mAP50-95", map50_95])

    # Simpan metrik per kelas
    class_summary_path = output_dir / "class_metrics.csv"
    class_ids = list(box.ap_class_index)
    with class_summary_path.open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file)
        writer.writerow(["class_id", "class_name", "precision", "recall", "mAP50", "mAP50-95"])

        for result_index, class_id in enumerate(class_ids):
            class_id = int(class_id)
            if isinstance(model.names, dict):
                class_name = model.names.get(class_id, str(class_id))
            else:
                class_name = model.names[class_id]

            class_precision, class_recall, class_map50, class_map50_95 = box.class_result(
                result_index
            )
            writer.writerow(
                [
                    class_id,
                    class_name,
                    float(class_precision),
                    float(class_recall),
                    float(class_map50),
                    float(class_map50_95),
                ]
            )

    print(f"\nHasil evaluasi tersimpan di: {output_dir}")
    print(f"- Ringkasan metrik : {summary_path.name}")
    print(f"- Metrik per kelas : {class_summary_path.name}")
    print("- Grafik dan confusion matrix dibuat oleh Ultralytics di folder yang sama.")

if __name__ == "__main__":
    main()