// Immutable projection of finance.setup.package, not an approval.
export const releasePackage = {
  "key": "NAMVIET_TCKT_QT01_2025_REV01",
  "digest": "686da8a55cbf47328c9567c9eb4bd6bf60c3e1a3f7c7331bd8d75c1d1d347c71",
  "cases": [
    {
      "code": "NV-I.1.1.A",
      "name": "Thanh toán trước khi giao hàng",
      "description": "TCKT/QT-01 · PL01 I.1.1.a · dòng 10–18. Mẫu M02. 01–03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R11",
          "mode": "any",
          "label": "Đề nghị thanh toán của NCC",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "SUPPLIER_PAYMENT_REQUEST"
          ]
        },
        {
          "code": "PL01_R13",
          "mode": "any",
          "label": "Xác nhận đặt hàng (1 trong 3)",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "QUOTATION",
            "PURCHASE_ORDER",
            "CONTRACT"
          ]
        },
        {
          "code": "PL01_R17",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        },
        {
          "code": "PL01_R18",
          "mode": "any",
          "label": "Hồ sơ liên quan theo hợp đồng",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "CONTRACT_SUPPORT"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.1.1.B",
      "name": "Thanh toán trước khi hoàn thành dịch vụ",
      "description": "TCKT/QT-01 · PL01 I.1.1.b · dòng 19–28. Mẫu M02. 01–03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R20",
          "mode": "any",
          "label": "Đề nghị thanh toán của NCC",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "SUPPLIER_PAYMENT_REQUEST"
          ]
        },
        {
          "code": "PL01_R22",
          "mode": "any",
          "label": "Xác nhận đặt hàng (1 trong 3)",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "QUOTATION",
            "PURCHASE_ORDER",
            "CONTRACT"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.1.2.A",
      "name": "Thanh toán sau khi giao hàng hóa",
      "description": "TCKT/QT-01 · PL01 I.1.2.a · dòng 30–38. Mẫu M02. 01–03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R31",
          "mode": "any",
          "label": "Đề nghị thanh toán của NCC",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "SUPPLIER_PAYMENT_REQUEST"
          ]
        },
        {
          "code": "PL01_R32",
          "mode": "any",
          "label": "Hóa đơn",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "INVOICE",
            "VAT_INVOICE"
          ]
        },
        {
          "code": "PL01_R33",
          "mode": "any",
          "label": "Xác nhận đặt hàng (1 trong 3)",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "QUOTATION",
            "PURCHASE_ORDER",
            "CONTRACT"
          ]
        },
        {
          "code": "PL01_R36",
          "mode": "any",
          "label": "Biên bản bàn giao hàng hóa",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "HANDOVER_RECORD"
          ]
        },
        {
          "code": "PL01_R37",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.1.2.B",
      "name": "Thanh toán sau khi hoàn thành dịch vụ",
      "description": "TCKT/QT-01 · PL01 I.1.2.b · dòng 39–48. Mẫu M02. 01–03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R41",
          "mode": "any",
          "label": "Hóa đơn",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "INVOICE",
            "VAT_INVOICE"
          ]
        },
        {
          "code": "PL01_R42",
          "mode": "any",
          "label": "Xác nhận đặt hàng (1 trong 3)",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "QUOTATION",
            "PURCHASE_ORDER",
            "CONTRACT"
          ]
        },
        {
          "code": "PL01_R45",
          "mode": "any",
          "label": "Biên bản nghiệm thu dịch vụ",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "ACCEPTANCE_RECORD"
          ]
        },
        {
          "code": "PL01_R46",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.2.1.A",
      "name": "Thanh toán trước khi giao hàng hóa",
      "description": "TCKT/QT-01 · PL01 I.2.1.a · dòng 51–63. Mẫu M02. 03–05 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R52",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        },
        {
          "code": "PL01_R53",
          "mode": "any",
          "label": "Đề nghị thanh toán của NCC",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "SUPPLIER_PAYMENT_REQUEST"
          ]
        },
        {
          "code": "PL01_R54",
          "mode": "any",
          "label": "Invoice (hóa đơn thương mại)",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "COMMERCIAL_INVOICE"
          ]
        },
        {
          "code": "PL01_R55",
          "mode": "any",
          "label": "Hợp đồng kinh tế",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "CONTRACT"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.2.1.B",
      "name": "Thanh toán trước khi hoàn thành dịch vụ",
      "description": "TCKT/QT-01 · PL01 I.2.1.b · dòng 64–72. Mẫu M02. 03–05 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R65",
          "mode": "any",
          "label": "Đề nghị thanh toán của NCC",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "SUPPLIER_PAYMENT_REQUEST"
          ]
        },
        {
          "code": "PL01_R66",
          "mode": "any",
          "label": "Invoice (hóa đơn thương mại)",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "COMMERCIAL_INVOICE"
          ]
        },
        {
          "code": "PL01_R67",
          "mode": "any",
          "label": "Hợp đồng kinh tế",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "CONTRACT"
          ]
        },
        {
          "code": "PL01_R70",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.2.2.A",
      "name": "Thanh toán sau khi giao hàng hóa",
      "description": "TCKT/QT-01 · PL01 I.2.2.a · dòng 74–86. Mẫu M02. 03–05 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R75",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        },
        {
          "code": "PL01_R76",
          "mode": "any",
          "label": "Đề nghị thanh toán của NCC",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "SUPPLIER_PAYMENT_REQUEST"
          ]
        },
        {
          "code": "PL01_R77",
          "mode": "any",
          "label": "Invoice (hóa đơn thương mại)",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "COMMERCIAL_INVOICE"
          ]
        },
        {
          "code": "PL01_R78",
          "mode": "any",
          "label": "Hợp đồng kinh tế",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "CONTRACT"
          ]
        },
        {
          "code": "PL01_R79",
          "mode": "any",
          "label": "Vận đơn",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "BILL_OF_LADING"
          ]
        },
        {
          "code": "PL01_R80",
          "mode": "any",
          "label": "Tờ khai hải quan đã thông quan",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "CUSTOMS_DECLARATION"
          ]
        },
        {
          "code": "PL01_R81",
          "mode": "any",
          "label": "Chứng nhận xuất xứ",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "CERTIFICATE_OF_ORIGIN"
          ]
        },
        {
          "code": "PL01_R82",
          "mode": "any",
          "label": "Chứng nhận chất lượng",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "CERTIFICATE_OF_QUALITY"
          ]
        },
        {
          "code": "PL01_R83",
          "mode": "any",
          "label": "Packing list",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "PACKING_LIST"
          ]
        },
        {
          "code": "PL01_R84",
          "mode": "any",
          "label": "Chứng nhận bảo hành",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WARRANTY_CERTIFICATE"
          ]
        },
        {
          "code": "PL01_R85",
          "mode": "any",
          "label": "Thông báo hàng đến",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "ARRIVAL_NOTICE"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.2.2.B",
      "name": "Thanh toán sau khi hoàn thành dịch vụ",
      "description": "TCKT/QT-01 · PL01 I.2.2.b · dòng 87–95. Mẫu M02. 03–05 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R88",
          "mode": "any",
          "label": "Đề nghị thanh toán của NCC",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "SUPPLIER_PAYMENT_REQUEST"
          ]
        },
        {
          "code": "PL01_R89",
          "mode": "any",
          "label": "Invoice (hóa đơn thương mại)",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "COMMERCIAL_INVOICE"
          ]
        },
        {
          "code": "PL01_R90",
          "mode": "any",
          "label": "Hợp đồng kinh tế",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "CONTRACT"
          ]
        },
        {
          "code": "PL01_R91",
          "mode": "any",
          "label": "Nghiệm thu dịch vụ hoặc bàn giao phần mềm theo loại dịch vụ",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "ACCEPTANCE_RECORD",
            "SOFTWARE_HANDOVER"
          ]
        },
        {
          "code": "PL01_R93",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.3.1",
      "name": "Thanh toán tiền lương, phụ cấp theo lương",
      "description": "TCKT/QT-01 · PL01 I.3.1 · dòng 97–100. Mẫu M02. 03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R98",
          "mode": "any",
          "label": "Bảng lương",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "PAYROLL"
          ]
        },
        {
          "code": "PL01_R98_TIME",
          "mode": "any",
          "label": "Bảng chấm công",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "TIMESHEET"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.3.2",
      "name": "Các khoản trích nộp theo lương",
      "description": "TCKT/QT-01 · PL01 I.3.2 · dòng 101–103. Mẫu M02. 03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R102",
          "mode": "any",
          "label": "Bảng tổng hợp trích nộp",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "PAYROLL_CONTRIBUTION_SUMMARY"
          ]
        },
        {
          "code": "PL01_R103",
          "mode": "any",
          "label": "Bảng tính chi tiết trích nộp",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "PAYROLL_CONTRIBUTION_DETAIL"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.3.3",
      "name": "Thanh toán các khoản tiền thưởng lễ tết",
      "description": "TCKT/QT-01 · PL01 I.3.3 · dòng 104–106. Mẫu M02. 03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R105",
          "mode": "any",
          "label": "Quyết định hoặc đề xuất được duyệt",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "APPROVED_PROPOSAL",
            "APPROVAL_DECISION"
          ]
        },
        {
          "code": "PL01_R106",
          "mode": "any",
          "label": "Danh sách bảng kê đính kèm",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "BONUS_LIST"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.3.4",
      "name": "Thanh toán chi phí hành chính thường xuyên",
      "description": "TCKT/QT-01 · PL01 I.3.4 · dòng 107–108. Mẫu M02. 03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R108",
          "mode": "any",
          "label": "Hóa đơn",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "INVOICE",
            "VAT_INVOICE"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-I.3.5",
      "name": "Thanh toán các khoản nhân công thuê ngoài",
      "description": "TCKT/QT-01 · PL01 I.3.5 · dòng 109–114. Mẫu M02 + 07-LĐTL. 03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02 + 07-LĐTL",
      "rules": [
        {
          "code": "PL01_R110",
          "mode": "any",
          "label": "Hợp đồng thuê khoán/thời vụ",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "LABOR_CONTRACT"
          ]
        },
        {
          "code": "PL01_R111",
          "mode": "any",
          "label": "Đề nghị thanh toán của tổ trưởng",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "TEAM_LEADER_REQUEST"
          ]
        },
        {
          "code": "PL01_R113",
          "mode": "any",
          "label": "CCCD nhân sự thuê ngoài",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORKER_IDENTITY"
          ]
        },
        {
          "code": "PL01_R114",
          "mode": "any",
          "label": "Nghiệm thu/thanh lý hợp đồng",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "ACCEPTANCE_RECORD",
            "CONTRACT_LIQUIDATION"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        },
        {
          "code": "07-LĐTL",
          "status": "ORIGINAL_NOT_MAPPED",
          "source_key": null
        }
      ]
    },
    {
      "code": "NV-I.3.6",
      "name": "Thanh toán các khoản chi đào tạo",
      "description": "TCKT/QT-01 · PL01 I.3.6 · dòng 115–118. Mẫu M02. 03 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "PAYMENT",
      "forms": "M02",
      "rules": [
        {
          "code": "PL01_R117",
          "mode": "any",
          "label": "Báo giá học phí",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "QUOTATION"
          ]
        },
        {
          "code": "PL01_R118",
          "mode": "any",
          "label": "Hóa đơn",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "INVOICE",
            "VAT_INVOICE"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M02",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTT.docx"
        }
      ]
    },
    {
      "code": "NV-II.1",
      "name": "Tạm ứng công tác phí",
      "description": "TCKT/QT-01 · PL01 II.1 · dòng 120–122. Mẫu M01 + M06. 01–02 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "ADVANCE",
      "forms": "M01 + M06",
      "rules": [
        {
          "code": "PL01_R122",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M01",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTU.docx"
        },
        {
          "code": "M06",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "M06.xlsx"
        }
      ]
    },
    {
      "code": "NV-II.2",
      "name": "Tạm ứng mua hàng",
      "description": "TCKT/QT-01 · PL01 II.2 · dòng 123–125. Mẫu M01 + M05. 01–02 ngày làm việc (ô hợp nhất O120:O125). Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "ADVANCE",
      "forms": "M01 + M05",
      "rules": [
        {
          "code": "PL01_R125",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M01",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "DNTU.docx"
        },
        {
          "code": "M05",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "M05.xlsx"
        }
      ]
    },
    {
      "code": "NV-III.1",
      "name": "Quyết toán tạm ứng phụ cấp công tác phí",
      "description": "TCKT/QT-01 · PL01 III.1 · dòng 127–131. Mẫu M03 + M04. 07–10 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "SETTLEMENT",
      "forms": "M03 + M04",
      "rules": [
        {
          "code": "PL01_R129",
          "mode": "any",
          "label": "Quyết định cử đi công tác",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "TRAVEL_DECISION"
          ]
        },
        {
          "code": "PL01_R130",
          "mode": "any",
          "label": "Giấy đi đường",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "TRAVEL_PAPER"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M03",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "QTTU.docx"
        },
        {
          "code": "M04",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "M04.xlsx"
        }
      ]
    },
    {
      "code": "NV-III.2",
      "name": "Hoàn trả chi phí CBNV được ủy quyền thanh toán thay hóa đơn từ 5 triệu đồng",
      "description": "TCKT/QT-01 · PL01 III.2 · dòng 132–138. Mẫu M07. 07–10 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "SETTLEMENT",
      "forms": "M07",
      "rules": [
        {
          "code": "PL01_R133",
          "mode": "any",
          "label": "Văn bản ủy quyền thanh toán thay được CTQ duyệt",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "PAYMENT_AUTHORIZATION"
          ]
        },
        {
          "code": "PL01_R134",
          "mode": "any",
          "label": "Hóa đơn",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "INVOICE",
            "VAT_INVOICE"
          ]
        },
        {
          "code": "PL01_R136",
          "mode": "any",
          "label": "Căn cứ thực hiện công việc",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "WORK_BASIS"
          ]
        },
        {
          "code": "PL01_R138",
          "mode": "any",
          "label": "Biên nhận chuyển khoản CBNV đến NCC",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "TRANSFER_RECEIPT"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M07",
          "status": "ORIGINAL_NOT_MAPPED",
          "source_key": null
        }
      ]
    },
    {
      "code": "NV-III.3",
      "name": "Quyết toán tạm ứng của nhân viên hành chính",
      "description": "TCKT/QT-01 · PL01 III.3 · dòng 139–140. Mẫu M03. 07–10 ngày làm việc. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.",
      "kind": "SETTLEMENT",
      "forms": "M03",
      "rules": [
        {
          "code": "PL01_R140",
          "mode": "any",
          "label": "Hóa đơn",
          "minimum": 1,
          "required": true,
          "condition": null,
          "categories": [
            "INVOICE",
            "VAT_INVOICE"
          ]
        }
      ],
      "source_templates": [
        {
          "code": "M03",
          "status": "SOURCE_HASH_PINNED",
          "source_key": "QTTU.docx"
        }
      ]
    }
  ],
  "policies": [
    {
      "kind": "PAYMENT",
      "name": "TCKT/QT-01 (2025) – Thanh toán"
    },
    {
      "kind": "ADVANCE",
      "name": "TCKT/QT-01 (2025) – Tạm ứng"
    },
    {
      "kind": "SETTLEMENT",
      "name": "TCKT/QT-01 (2025) – Quyết toán tạm ứng"
    }
  ],
  "sources": [
    {
      "key": "DNTU.docx",
      "sha256": "9d7c0205bcb5a12918c7e479b6d11ae36bec832b381e43bb7c1677dac51046c6"
    },
    {
      "key": "DNTT.docx",
      "sha256": "e796248e9848d025bc65e0a64c085ab5b49215847e5590eb294fd5150732e38e"
    },
    {
      "key": "QTTU.docx",
      "sha256": "e647883c51d41e5c47b4c7336418e280493069d9f92fcb3dcaab0898d2ff4abc"
    },
    {
      "key": "M04.xlsx",
      "sha256": "fbac9c99f38a3e96e5250b44223aaf7e10bf1b4e88a1778ba15434bc39274523"
    },
    {
      "key": "M05.xlsx",
      "sha256": "f6673b9700317367c2ede85bb57be450709b4f461be9ad297f48e8123b3510e3"
    },
    {
      "key": "M06.xlsx",
      "sha256": "ca6dc3030d8952cd5ffe42c77231348231df278d4e3d38bf609ea12292aaf059"
    },
    {
      "key": "QT2025",
      "sha256": "c9fee768c85a5d4c1edd8314d8d5a6eeed3d1a3a6784d60abe1526eb3effadbb"
    },
    {
      "key": "PL2025",
      "sha256": "693bd8541e3d49b06143cf9035466e03fa3ce261fb978248f6db5ddd56e5a2d0"
    },
    {
      "key": "BM2025",
      "sha256": "ca6b182f2b6641bba198f28c22417cd547992cd91ff12f41d63012b994e4be12"
    },
    {
      "key": "SCAN2025",
      "sha256": "e6c34051f9acdf4642f20ca92c71408e7d92588e64be999219f14197f2353384"
    }
  ]
};
