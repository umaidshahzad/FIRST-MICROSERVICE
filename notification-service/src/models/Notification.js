const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true },
    userId: { type: String, required: true },
    message: { type: String, required: true },
    status: { type: String, default: 'SENT' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Notification', notificationSchema);