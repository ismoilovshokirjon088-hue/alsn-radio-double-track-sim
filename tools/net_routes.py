import json, urllib.request
op=urllib.request.build_opener(urllib.request.ProxyHandler({}))
P={'T':(41.291,69.287),'Jizzax':(40.098,67.842),'Samarqand':(39.686,66.929),'Navoiy':(40.073,65.396),'Buxoro':(39.722,64.548),'Qarshi':(38.821,65.777),'Miskin':(41.38,61.264),'Urganch':(41.537,60.632),'Xiva':(41.377,60.377),
'Angren':(40.999,70.083),'Pop':(40.857,71.149),'Namangan':(41.0,71.644),'Andijon':(40.763,72.351),'Boysun':(38.105,67.199),'Qumqorgon':(37.834,67.592),'Termiz':(37.251,67.286),'Uchquduq':(42.02,63.733),'Nukus':(42.438,59.643),'Qongirot':(43.041,58.841),
'Qoqon':(40.519,70.928),'Margilon':(40.443,71.723),'Sariosiyo':(38.367,68.009),'Kitob':(39.09,66.837),'YZarafshon':(41.568,64.172),'Olot':(39.412,63.797),'Chinoz':(40.947,68.751),'Xovos':(40.211,68.836),'Bekobod':(40.215,69.228),'Guliston':(40.496,68.765),'Xojakent':(41.618,69.917),'Xujand':(40.225,69.729),'Konibodom':(40.317,70.37),'Turkmanobod':(39.103,63.57),'Farob':(39.169,63.601),'Dashoguz':(41.85,59.977),'Kerki':(37.817,65.176),'Kelif':(37.364,66.317),'Talimarjon':(38.279,65.559),'Sariagoch':(41.465,69.148),'Osh':(40.544,72.808),'Qorasuv':(40.711,72.879),'Shymkent':(42.299,69.61),'Dushanbe':(38.557,68.8)}
R={'afrosiyob':['T','Jizzax','Samarqand','Navoiy','Buxoro'],'karshi':['T','Samarqand','Qarshi'],'manguberdi':['T','Samarqand','Buxoro','Miskin','Urganch','Xiva'],'andijon':['T','Angren','Pop','Namangan','Andijon'],
'termiz':['T','Samarqand','Qarshi','Boysun','Qumqorgon','Termiz'],'nukus':['T','Samarqand','Navoiy','Uchquduq','Miskin','Nukus','Qongirot'],'fargona':['Qoqon','Margilon','Andijon'],
'f_sariosiyo':['Termiz','Sariosiyo'],'f_kitob':['Qarshi','Kitob'],'f_zarafshon':['Navoiy','YZarafshon'],'f_olot':['Buxoro','Olot'],'sim':['T','Chinoz','Guliston','Jizzax'],'f_bekobod':['Xovos','Bekobod'],'f_xojakent':['T','Xojakent'],'x_xujand':['Bekobod','Xujand','Konibodom','Qoqon'],'x_farob':['Buxoro','Olot','Farob','Turkmanobod'],'x_kerki':['Qarshi','Talimarjon','Kerki','Kelif','Termiz'],'x_dashoguz':['Nukus','Dashoguz','Urganch'],'x_shymkent':['T','Sariagoch','Shymkent'],'x_osh':['Andijon','Qorasuv','Osh'],'x_dushanbe':['Termiz','Sariosiyo','Dushanbe']}
out={}
for k,seq in R.items():
    u="http://localhost:8989/route?profile=all_tracks&points_encoded=false&"+"&".join(f"point={P[s][0]},{P[s][1]}" for s in seq)
    try:
        d=json.load(op.open(u,timeout=60)); p=d['paths'][0]
        out[k]={'seq':seq,'km':round(p['distance']/1000,1),'pts':p['points']['coordinates']}
        print(k, out[k]['km'], len(out[k]['pts']))
    except Exception as e:
        try: msg=json.load(e)['message']
        except Exception: msg=str(e)
        print(k,'FAIL',msg[:160])
json.dump(out,open('/home/user/net/routes.json','w'))
