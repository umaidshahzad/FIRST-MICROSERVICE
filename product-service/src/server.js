require("dotenv").config()
const express=require("express")
const cors=require("cors")
const mongoose=require("mongoose")
const ProductRoutes=require("./routes/productRoutes")
const { randomUUID } = require('crypto');

const app=express()
app.use(express.json())
app.use(cors())

app.use((req, res, next) => {
  const correlationId = req.headers['x-correlation-id'] || randomUUID();
  req.correlationId = correlationId;
  res.setHeader('X-Correlation-Id', correlationId);

  const start = Date.now();
  res.on('finish', () => {
    console.log(
      `[${correlationId.slice(0, 8)}] product-service ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms)`
    );
  });
  next();
});

app.get("/health",async(req,res)=>{
     res.status(200).json({service:"Product-Service",status:"UP"})
})
app.use("/api/products",ProductRoutes)

app.use((err,req,res,next)=>{
    console.error('[Product service error]:',err.message)
    res.status(500).json({message:"Internal Server Error in Product Service"})
})

const PORT=process.env.PORT || 4002
mongoose.connect(process.env.MONGO_URI)
.then(()=>{
    console.log("Product DB connection successfull")
    const server = app.listen(PORT,()=>{console.log(`product-service running on port ${PORT}`)})
    server.keepAliveTimeout = 65000
    server.headersTimeout = 66000
})
.catch((err)=>{
    console.error(`error in product service : ${err.message}`)
    process.exit(1)

})
