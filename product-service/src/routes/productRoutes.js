const express = require('express');
const Product = require('../models/Product');

const router = express.Router();

// POST /api/products
router.post('/', async (req, res) => {
  const { name, price, stock, category } = req.body;
  const createdBy=req.headers["x-user-id"]|| "system"

  if (!name || price === undefined) {
    return res.status(400).json({ message: 'Name and price are required' });
  }

  const product = await Product.create({ name, price, stock, category,createdBy });
  res.status(201).json(product);
});

// GET /api/products
router.get('/', async (req, res) => {
  const products = await Product.find().sort({ createdAt: -1 });
  res.json(products);
});

// GET /api/products/:id
router.get("/:id",async(req,res)=>{
    const found=await Product.findById(req.params.id)
    if(!found){
        return res.status(404).json({
            message:"Product not found"
        })
    }
    res.status(200).json(found)
})

module.exports = router;


