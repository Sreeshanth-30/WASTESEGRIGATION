♻️ Smart Waste Segregation & Monitoring System (IoT + BI)

📌 Overview

This project presents a Smart Waste Segregation and Monitoring System that integrates IoT, DBMS, and Business Intelligence (BI) to improve waste management efficiency. The system automatically segregates waste into wet and dry categories and monitors bin fill levels in real time. The collected data is stored in a database and visualized through an interactive dashboard for better decision-making.


🚀 Features
Automatic wet & dry waste segregation using moisture sensor
Real-time bin level monitoring using ultrasonic sensor
ESP32-based IoT system for data processing and transmission
Threshold-based alert system (≥70%)
MySQL database for data storage
Interactive BI dashboard using IBM Cognos Analytics
Data visualization with charts, KPIs, and reports
Area-wise waste analysis and monitoring

🏗️ System Architecture
Waste Input → Sensors → ESP32 → Wi-Fi → MySQL Database → BI Dashboard → User
⚙️ Hardware Components
ESP32 Microcontroller
Moisture Sensor
Ultrasonic Sensor
Servo Motor
Buzzer
Power Supply

💻 Software & Tools
MySQL (Database)
IBM Cognos Analytics (Dashboard)
HTML, CSS, JavaScript (Frontend)
Arduino IDE (Programming)

📊 Dataset
Dataset contains 10,000+ records
Includes:
Bin ID
Area
Fill Level (%)
Waste Type
Alert Status
Timestamp

📈 Dashboard Features
KPI Cards (Total Bins, Alerts, Critical Bins)
Bar Chart (Bin Levels)
Pie Chart (Status Distribution)
Line Chart (Trends Over Time)
Filters (Area, Status, Date)
🔄 Workflow

Waste is input into the system
Moisture sensor detects waste type
Servo motor segregates waste
Ultrasonic sensor measures bin level
ESP32 processes and sends data via Wi-Fi
Data stored in MySQL database
Dashboard visualizes data in real time
Alerts generated for critical bins

📊 Business Intelligence
Data is processed and analyzed
Visual insights generated using dashboard
Supports data-driven decision making
🔮 Future Enhancements
GPS-based bin tracking
Mobile application integration
AI-based waste classification
Predictive analytics
Solar-powered system

📚 References
Smart Waste Management using IoT – IJARIIT
IoT-Based Intelligent Waste Management System – Springer
Sustainable IoT Waste System – ScienceDirect

👨‍💻 Author
SREESHANTH B

📜 License

This project is for academic and educational purposes.
