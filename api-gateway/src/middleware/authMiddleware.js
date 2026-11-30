// const jwt=require("jsonwebtoken")

// function verifyToken(req,res,next){
//     //first delete the header to prevent spoofing
//     delete req.headers['x-user-id']
//     delete req.headers['x-user-role']

//     //let anyone who wants to fetch products but prevent writes(post,put,delete)
//     if(req.method==="GET"){
//         return next()
//     }

//     const authHeader=req.headers.authorization;
//     if(!authHeader || !authHeader.startsWith("Bearer ")){
//         return res.status(401).json({ message: 'Access denied. No token provided.' });
//     }
//     const token=authHeader.split(" ")[1]

//     try {
//         const decoded=jwt.verify(token,process.env.JWT_SECRET)
//         req.headers["x-user-id"]=decoded.userId;
//         req.headers["x-user-role"]=decoded.role;
//         next();
        
//     } catch (err) {
//         return res.status(401).json({ message: err.message })
        
//     }


// }

// module.exports=verifyToken;




const jwt = require('jsonwebtoken');

function createAuthMiddleware({ allowPublicGet = false } = {}) {
  return function verifyToken(req, res, next) {
    delete req.headers['x-user-id'];
    delete req.headers['x-user-role'];

    if (allowPublicGet && req.method === 'GET') {
      return next();
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Access denied. No token provided.' });
    }

    const token = authHeader.split(' ')[1];

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      req.headers['x-user-id'] = decoded.userId;
      req.headers['x-user-role'] = decoded.role;
      next();
    } catch (err) {
      return res.status(401).json({ message: 'Invalid or expired token.' });
    }
  };
}

module.exports = createAuthMiddleware;