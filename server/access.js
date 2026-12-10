const { doctorIdleTimeoutMs } = require('./session-policy');

function requireRole(...roles) {
  return async (req, res, next) => {
    const now = Date.now();
    if (req.session.doctorUser && req.session.doctorLastSeen && now - req.session.doctorLastSeen > doctorIdleTimeoutMs) {
      delete req.session.doctorUser;
      delete req.session.adminUser;
      delete req.session.doctorLastSeen;
      if (req.session.user?.role === 'DOCTOR') delete req.session.user;
    }

    const roleUsers = {
      PATIENT: req.session.patientUser,
      DOCTOR: req.session.doctorUser,
      ADMIN: req.session.adminUser,
    };
    const matchedRole = roles.find((role) => role === 'ADMIN' ? roleUsers.ADMIN?.role === 'DOCTOR' && roleUsers.ADMIN.isAdmin === true : roleUsers[role]?.role === role);
    if (matchedRole) {
      if(matchedRole==='ADMIN'){
        try{const row=await require('./db').pool.query("SELECT id FROM users WHERE id=$1 AND role='DOCTOR' AND status='ACTIVE' AND metadata->>'isAdmin'='true'",[roleUsers.ADMIN.id]);if(!row.rowCount)return res.status(403).json({message:'Admin access is no longer available.'});}
        catch(error){return next(error);}
      }
      req.authUser = roleUsers[matchedRole];
      req.session.user = req.authUser;
      if (matchedRole === 'DOCTOR') req.session.doctorLastSeen = now;
      return next();
    }

    const userRole = req.session.user?.role;
    if ((userRole!=='ADMIN' && roles.includes(userRole)) || (roles.includes('ADMIN') && userRole === 'DOCTOR' && req.session.user.isAdmin === true)) {
      if(userRole==='DOCTOR' && roles.includes('ADMIN') && !roles.includes('DOCTOR')){
        try{const row=await require('./db').pool.query("SELECT id FROM users WHERE id=$1 AND role='DOCTOR' AND status='ACTIVE' AND metadata->>'isAdmin'='true'",[req.session.user.id]);if(!row.rowCount)return res.status(403).json({message:'Admin access is no longer available.'});}
        catch(error){return next(error);}
      }
      req.authUser = req.session.user;
      if (userRole === 'DOCTOR') req.session.doctorLastSeen = now;
      return next();
    }

    return res.status(401).json({ message: `Login required for ${roles.join(' or ')} access.` });
  };
}

module.exports = { requireRole };
