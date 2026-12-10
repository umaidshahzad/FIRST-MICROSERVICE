const mongoose = require('mongoose');

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 0 },
    stock: { type: Number, required: true, min: 0, default: 0 },
    category: { type: String, default: 'General' },
    createdBy: { type: String, default: 'system' }, // User ID passed by API Gateway
    deductedOrderIds: { type: [String], default: [] },
    restoredOrderIds: { type: [String], default: [] }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Product', productSchema);